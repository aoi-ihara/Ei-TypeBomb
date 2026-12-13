import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import type { OfflineAnswerMode } from "@/lib/answer-mode";

function Instruction({
    icon,
    children,
}: {
    icon: IconName;
    children: ReactNode;
}) {
    return (
        <div className="flex gap-2">
            <span className="shrink-0" aria-hidden="true">
                <Icon name={icon} />
            </span>
            <span data-cursor="text">{children}</span>
        </div>
    );
}

export default function GameInstructions({
    formats,
    online = false,
    showSync = false,
}: {
    formats: readonly OfflineAnswerMode[];
    online?: boolean;
    showSync?: boolean;
}) {
    const modes = new Set(formats);

    return (
        <div className="flex flex-col gap-4">
            {online && (
                <Instruction icon="clock">
                    自分の番になったら、制限時間内に問題に回答してください。
                </Instruction>
            )}
            {modes.size > 1 && (
                <Instruction icon="info">
                    問題によって学習形式が切り替わることがあります。
                </Instruction>
            )}
            {modes.has("input") && (
                <>
                    <Instruction icon="keyboard">
                        英数字は半角、日本語は半角のローマ字で入力してください。
                    </Instruction>
                    <Instruction icon="lightbulb">
                        {online ? (
                            <>時間が経過するとヒントが自動的に表示されます。</>
                        ) : (
                            <>
                                分からない場合は、
                                <strong>スペースキーを2回押す</strong>
                                と解答が表示されます。
                            </>
                        )}
                    </Instruction>
                </>
            )}
            {modes.has("selection") && (
                <>
                    <Instruction icon="squareCheck">
                        正しい回答を選択してください。数字キーの1〜4でも回答できます。
                    </Instruction>
                    {!online && (
                        <Instruction icon="lightbulb">
                            分からない場合は、「分からない」を押すか、
                            <strong>スペースキーを2回押す</strong>
                            と正解が表示されます。
                        </Instruction>
                    )}
                </>
            )}
            {modes.has("card") && (
                <>
                    <Instruction icon="playingCardsFan">
                        解答を思い出してから、斜線部分をタップするか、Enterキーを押して解答を表示してください。
                    </Instruction>
                    <Instruction icon="squareCheck">
                        思い出せなかった場合は×（左矢印キーまたは1）、思い出せた場合は✓（右矢印キーまたは2）を選択してください。
                    </Instruction>
                    <Instruction icon="lightbulb">
                        分からない場合は、「分からない」を押すか、
                        <strong>スペースキーを2回押す</strong>
                        と解答が表示されます。その後、「続ける」またはEnterキーで次の問題へ進めます。
                    </Instruction>
                </>
            )}
            {showSync && (
                <Instruction icon="user">
                    サインインすることで、ブラウザを超えて問題の学習データが同期されます。
                </Instruction>
            )}
        </div>
    );
}
