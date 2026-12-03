type Props = {
    checked: boolean;
    onChange: (checked: boolean) => void;
    className?: string;
    disabled?: boolean;
    ariaLabel?: string;
};

export default function Toggle({
    checked, onChange, className = "", disabled = false, ariaLabel,
}: Props) {
    return (
        <div data-cursor="button" className={`rounded-full flex ${className}`}>
            <button
                type="button"
                aria-pressed={checked}
                aria-label={ariaLabel}
                disabled={disabled}
                className={`w-16 ${checked ? "bg-cyan-600" : "bg-(--color-background-secondary)"} h-8 rounded-full p-1 transition-all duration-(--duration-etb) ease-etb active:scale-95 cursor-pointer`}
                onClick={() => onChange(!checked)}
            >
                <div
                    className={`h-6 w-8 rounded-full ${checked ? "bg-white" : "bg-(--color-foreground)"} ${checked ? "ml-6" : ""} transition-all duration-(--duration-etb) ease-etb`}
                />
            </button>
        </div>
    );
}
