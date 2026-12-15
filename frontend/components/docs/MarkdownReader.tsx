"use client";

import ReactMarkdown from "react-markdown";
import Button from "@/components/ui/Button";
import Shell from "@/components/layout/Shell";
import {
    useState,
    useRef,
    useEffect,
    isValidElement,
    type ReactNode,
} from "react";
import Image from "next/image";

function CopyCodeBlock({ code }: { code: string }) {
    const [copied, setCopied] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        return () => {
            if (timer.current) clearTimeout(timer.current);
        };
    }, []);

    const handleCopy = async () => {
        await navigator.clipboard.writeText(code);

        setCopied(true);

        if (timer.current) clearTimeout(timer.current);

        timer.current = setTimeout(() => {
            setCopied(false);
            timer.current = null;
        }, 3000);
    };

    return (
        <div className="mb-2">
            <Button
                variant="text"
                iconName={copied ? "check" : "copy"}
                onClick={handleCopy}
                font="mono"
            >
                {code}
            </Button>
        </div>
    );
}

export function MarkdownReader({
    title,
    content,
}: {
    title: string;
    content: string;
}) {
    return (
        <Shell title={title} size="large" className="flex flex-col px-4 gap-8">
            <div className="block">
                <ReactMarkdown
                    components={{
                        h2: ({ children }) => (
                            <h2
                                className="font-bold font-mono text-xl my-8"
                                data-cursor="text"
                            >
                                {children}
                            </h2>
                        ),
                        h3: ({ children }) => (
                            <h3
                                className="font-bold font-mono my-8"
                                data-cursor="text"
                            >
                                {children}
                            </h3>
                        ),
                        p: ({ children }) => (
                            <div className="mb-2" data-cursor="text">
                                {children}
                            </div>
                        ),
                        ol: ({ children }) => (
                            <ol
                                className="list-decimal list-outside ml-8 my-2 flex flex-col gap-2"
                                data-cursor="text"
                            >
                                {children}
                            </ol>
                        ),
                        ul: ({ children }) => (
                            <ul
                                className="list-disc list-outside ml-8 my-2 flex flex-col gap-2"
                                data-cursor="text"
                            >
                                {children}
                            </ul>
                        ),
                        li: ({ children }) => (
                            <li
                                className="text-gray-800 dark:text-gray-200"
                                data-cursor="text"
                            >
                                {children}
                            </li>
                        ),
                        a: ({ href, children }) => (
                            <Button
                                iconName="squareArrowOutUpRight"
                                variant="text"
                                href={href}
                            >
                                {children}
                            </Button>
                        ),
                        pre: ({ children }) => {
                            const code = isValidElement<{
                                children?: ReactNode;
                            }>(children)
                                ? String(children.props.children ?? "").replace(
                                      /\n$/,
                                      "",
                                  )
                                : "";

                            return <CopyCodeBlock code={code} />;
                        },
                        img: ({ src, alt }) => {
                            if (typeof src !== "string" || !src) return null;

                            return (
                                <Image
                                    src={src}
                                    alt={alt ?? ""}
                                    width={1200}
                                    height={800}
                                    className="w-auto max-w-full h-auto rounded-lg mb-2"
                                    loading="lazy"
                                />
                            );
                        },
                    }}
                >
                    {content}
                </ReactMarkdown>
            </div>
        </Shell>
    );
}
