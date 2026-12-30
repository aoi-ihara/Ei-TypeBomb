import { reportServerIncident } from "@/lib/server-incidents";
import "server-only";
import { promptVersionOptions } from "@/lib/posthog-prompt-options";
import { Prompts } from "@posthog/ai";
import { PostHog } from "posthog-node";

type JsonRecord = Record<string, unknown>;
type SchemaProperty = {
    [key: string]: unknown;
    description?: string;
    properties?: Record<string, SchemaProperty>;
    items?: SchemaProperty;
};
type McpTool = {
    name: string;
    description: string;
    inputSchema: {
        properties?: Record<string, SchemaProperty | undefined>;
        [key: string]: unknown;
    };
};

type Descriptions = {
    server?: string;
    tools?: Record<
        string,
        { description?: string; properties?: Record<string, string> }
    >;
    roomProperties?: Record<string, string>;
    itemProperties?: Record<string, string>;
};

const PROMPT_NAME = "etb-mcp-descriptions";
let lastIncidentAt: number | undefined;

// Use PostHog's app host for prompt retrieval, not the event ingestion host.
// A personal API key with llm_prompt:read is required.
const token = process.env.NEXT_PUBLIC_ETB_API_POSTHOG_PUBLISHABLE;
const personalApiKey = process.env.ETB_API_POSTHOG_SECRET;
const prompts =
    token && personalApiKey
        ? new Prompts({
              posthog: new PostHog(token, {
                  host: "https://us.posthog.com",
                  personalApiKey,
              }),
          })
        : null;

function record(value: unknown): JsonRecord | null {
    return typeof value === "object" && value !== null && !Array.isArray(value)
        ? (value as JsonRecord)
        : null;
}

function normalizeSetTerminology(value: string): string {
    const identifiers =
        /\b(list_rooms|create_room|get_room|update_room|room_identifier|room_id)\b/g;
    // Preserve URLs, paths, scopes and code literals, except exact renamed MCP identifiers.
    const literals =
        /(?:https?:\/\/|\/|etb:)[^\s<>"'`]+|`[^`]*`|\b[\w]+(?:[-_.:/][\w]+)+\b/g;
    const prose = (text: string) =>
        text
            .replaceAll("ルーム", "セット")
            .replace(identifiers, (name) => name.replace("room", "set"))
            .replace(/\brooms?\b/gi, (word) =>
                word[0] === "R"
                    ? word.length === 5
                        ? "Sets"
                        : "Set"
                    : word.length === 5
                      ? "sets"
                      : "set",
            );
    let result = "";
    let offset = 0;
    for (const match of value.matchAll(literals)) {
        const index = match.index!;
        result += prose(value.slice(offset, index));
        const literal = match[0];
        result += literal.replace(
            /^(`?)(list_rooms|create_room|get_room|update_room|room_identifier|room_id)(`?)$/,
            (_, before, name, after) =>
                before + name.replace("room", "set") + after,
        );
        offset = index + literal.length;
    }
    return result + prose(value.slice(offset));
}

function description(value: unknown): string | undefined {
    return typeof value === "string" && value.trim().length > 0
        ? normalizeSetTerminology(value)
        : undefined;
}

function stringMap(value: unknown): Record<string, string> {
    const source = record(value);
    if (!source) return {};
    return Object.fromEntries(
        Object.entries(source)
            .filter(
                (entry): entry is [string, string] =>
                    description(entry[1]) !== undefined,
            )
            .map(([key, value]) => [key, normalizeSetTerminology(value)]),
    );
}

function parseDescriptions(value: string): Descriptions {
    const parsed = record(JSON.parse(value));
    if (!parsed) throw new Error("MCP descriptions must be a JSON object");
    const tools = record(parsed.tools);
    const toolDescriptions: NonNullable<Descriptions["tools"]> = {};
    if (tools) {
        for (const [name, value] of Object.entries(tools)) {
            const tool = record(value);
            if (!tool) continue;
            toolDescriptions[name] = {
                description: description(tool.description),
                properties: stringMap(tool.properties),
            };
        }
    }
    return {
        server: description(parsed.server),
        tools: toolDescriptions,
        roomProperties: {
            ...stringMap(parsed.roomProperties),
            ...stringMap(parsed.setProperties),
        },
        itemProperties: stringMap(parsed.itemProperties),
    };
}

function overlayProperties(
    base: Record<string, SchemaProperty | undefined> | undefined,
    toolProperties: Record<string, string> | undefined,
    roomProperties: Record<string, string>,
    itemProperties: Record<string, string>,
): Record<string, SchemaProperty | undefined> | undefined {
    if (!base) return base;
    return Object.fromEntries(
        Object.entries(base).map(([name, property]) => {
            if (!property) return [name, property];
            const legacyName = name.replace(/^set_/, "room_");
            const replacement =
                toolProperties?.[name] ??
                toolProperties?.[legacyName] ??
                roomProperties[name] ??
                roomProperties[legacyName];
            const updated: SchemaProperty = {
                ...property,
                ...(replacement ? { description: replacement } : {}),
            };
            if (name === "items" && property.items?.properties) {
                updated.items = {
                    ...property.items,
                    properties: Object.fromEntries(
                        Object.entries(property.items.properties).map(
                            ([key, item]) => [
                                key,
                                itemProperties[key]
                                    ? {
                                          ...item,
                                          description: itemProperties[key],
                                      }
                                    : item,
                            ],
                        ),
                    ),
                };
            }
            return [name, updated];
        }),
    );
}

/**
 * Change only descriptions. Tool names, argument types, validation constraints
 * and execution logic are always owned by the checked-in source code.
 */
export async function getMcpPresentation<T extends McpTool>(
    baseTools: T[],
    fallbackInstructions: string,
): Promise<{ instructions: string; tools: T[] }> {
    let managed: Descriptions = {};
    if (prompts) {
        try {
            const result = await prompts.get(PROMPT_NAME, {
                ...promptVersionOptions,
                fallback: JSON.stringify({ server: fallbackInstructions }),
            });
            managed = parseDescriptions(result.prompt);
        } catch {
            if (
                lastIncidentAt === undefined ||
                Date.now() - lastIncidentAt >= 60_000
            ) {
                lastIncidentAt = Date.now();
                reportServerIncident({
                    service: "web",
                    stage: "mcp",
                    code: "MCP_DESCRIPTIONS_UNAVAILABLE",
                    operation: "mcp.descriptions",
                    outcome: "degraded",
                });
            }
            console.warn("Unable to load MCP descriptions from PostHog");
        }
    }

    return {
        instructions: managed.server ?? fallbackInstructions,
        tools: baseTools.map((tool) => {
            const legacyName = tool.name.replace(/_sets?$/, (suffix) =>
                suffix.replace("set", "room"),
            );
            const remote =
                managed.tools?.[tool.name] ?? managed.tools?.[legacyName];
            // Password/visibility semantics are part of the write contract, not
            // editable copy. Older managed prompts may still say private requires a password.
            const isSetWrite =
                tool.name === "create_set" || tool.name === "update_set";
            const properties = overlayProperties(
                tool.inputSchema.properties,
                remote?.properties,
                managed.roomProperties ?? {},
                managed.itemProperties ?? {},
            );
            if (isSetWrite && properties) {
                for (const key of ["visibility", "password"]) {
                    properties[key] = tool.inputSchema.properties?.[key];
                }
            }
            return {
                ...tool,
                description: isSetWrite
                    ? tool.description
                    : (remote?.description ?? tool.description),
                inputSchema: {
                    ...tool.inputSchema,
                    properties,
                },
            } as T;
        }),
    };
}
