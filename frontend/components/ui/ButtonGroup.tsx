import type { ComponentPropsWithoutRef } from "react";

type ButtonGroupProps = ComponentPropsWithoutRef<"div"> & {
    direction?: "horizontal" | "vertical";
};

/**
 * Groups adjacent Button wrappers with 4, 2 or 0 spacing units
 * according to the number of text variants at each boundary.
 */
export default function ButtonGroup({
    children,
    className = "",
    direction = "horizontal",
    ...props
}: ButtonGroupProps) {
    const spacing =
        direction === "vertical"
            ? "flex-col [&>*+*]:mt-4 [&>[data-variant=text]+*]:mt-2 [&>*+[data-variant=text]]:mt-2 [&>[data-variant=text]+[data-variant=text]]:mt-0"
            : "flex-row [&>*+*]:ms-4 [&>[data-variant=text]+*]:ms-2 [&>*+[data-variant=text]]:ms-2 [&>[data-variant=text]+[data-variant=text]]:ms-0";

    return (
        <div {...props} className={`flex gap-0 ${spacing} ${className}`}>
            {children}
        </div>
    );
}
