import { Plug } from "lucide-react";
import Image from "next/image";

// Local SVG assets from https://svgl.app/.
function BrandMark({ app }: { app: string }) {
	if (app === "chatgpt") {
		// The SVGL mark fills about two-thirds of its viewBox.
		return (
			<>
				<Image
					alt=""
					className="scale-150 dark:hidden"
					height={16}
					src="/integrations/openai-light.svg"
					width={16}
				/>
				<Image
					alt=""
					className="hidden scale-150 dark:block"
					height={16}
					src="/integrations/openai-dark.svg"
					width={16}
				/>
			</>
		);
	}
	if (app === "claude") {
		return (
			<Image alt="" height={16} src="/integrations/claude.svg" width={16} />
		);
	}
	return <Plug className="size-4" />;
}

export function ConnectionIcon({ name }: { name: string }) {
	return (
		<span
			aria-hidden="true"
			className="inline-flex size-5 shrink-0 items-center justify-center"
		>
			<BrandMark app={name.trim().toLowerCase()} />
		</span>
	);
}
