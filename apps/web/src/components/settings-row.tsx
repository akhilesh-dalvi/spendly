import type { ReactNode } from "react";

/** One setting: its name on the left and its control on the right. */
export function SettingsRow({
	children,
	control,
	description,
	id,
	title,
}: {
	/** Anything else about the setting, below its name. */
	children?: ReactNode;
	control: ReactNode;
	description?: string;
	/** Names the control: `<id>-label` and `<id>-description`. */
	id: string;
	title: string;
}) {
	return (
		<div className="flex items-center justify-between gap-4 px-4 py-3">
			<div className="grid min-w-0 gap-1 text-sm">
				<p className="font-medium" id={`${id}-label`}>
					{title}
				</p>
				{description ? (
					<p className="text-muted-foreground" id={`${id}-description`}>
						{description}
					</p>
				) : null}
				{children}
			</div>
			<div className="shrink-0">{control}</div>
		</div>
	);
}
