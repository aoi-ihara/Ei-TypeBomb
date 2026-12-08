import Button from "./Button";
import Collapsible from "./Collapsible";

export default function ApplyChanges({
    open,
    pending,
    disabled,
    onClick,
}: {
    open: boolean;
    pending: boolean;
    disabled?: boolean;
    onClick?: () => void;
}) {
    const visible = open || pending;
    return (
        <Collapsible
            open={visible}
            className={`flex z-2 ${visible ? "mt-4" : "scale-y-0 py-0 opacity-0 blur-md pointer-events-none"} flex-col gap-4 origin-top ease-etb transition-all duration-(--duration-etb)`}
            childrenClassName="flex flex-col gap-4 items-center"
        >
            <Button
                className="w-full"
                iconName="check"
                type={onClick ? "button" : "submit"}
                onClick={onClick}
                disabled={disabled || !visible || pending}
                loading={pending}
                loadingText="保存中…"
            >
                変更を適応
            </Button>
        </Collapsible>
    );
}
