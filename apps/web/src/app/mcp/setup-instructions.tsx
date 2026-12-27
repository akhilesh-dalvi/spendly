import { ExternalLink } from "lucide-react";
import {
	Accordion,
	AccordionContent,
	AccordionItem,
	AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { ConnectionIcon } from "./connection-icon";

export function SetupInstructions() {
	return (
		<Accordion collapsible type="single">
			<AccordionItem value="chatgpt">
				<AccordionTrigger>
					<span className="flex items-center gap-3">
						<ConnectionIcon name="ChatGPT" />
						Connect to ChatGPT
					</span>
				</AccordionTrigger>
				<AccordionContent className="flex flex-col items-start gap-4">
					<Button asChild size="sm" variant="outline">
						<a
							href="https://chatgpt.com/plugins"
							rel="noopener noreferrer"
							target="_blank"
						>
							Open ChatGPT Plugins
							<ExternalLink data-icon="inline-end" />
						</a>
					</Button>
					<ol className="flex list-decimal flex-col gap-3 pl-5">
						<li>
							In ChatGPT:{" "}
							<strong>Plugins → + Add → Add custom MCP server</strong>.
						</li>
						<li>
							Name it <strong>Spendly</strong>. Under{" "}
							<strong>Connection</strong>, paste the Spendly link copied above.
						</li>
						<li>
							Choose <strong>OAuth</strong>, review the notice, then select{" "}
							<strong>Create as a plugin</strong>.
						</li>
						<li>
							Sign in to Spendly, choose what ChatGPT can do, and select{" "}
							<strong>Allow</strong>.
						</li>
						<li>
							Return to ChatGPT. Install the plugin, start a new chat, and type{" "}
							<strong>@</strong> to select Spendly.
						</li>
					</ol>
					<p className="text-muted-foreground text-xs">
						Available options depend on your account and workspace settings.
					</p>
					<Button asChild size="sm" variant="link">
						<a
							href="https://developers.openai.com/plugins/deploy/connect-chatgpt"
							rel="noopener noreferrer"
							target="_blank"
						>
							ChatGPT setup guide
							<ExternalLink data-icon="inline-end" />
						</a>
					</Button>
				</AccordionContent>
			</AccordionItem>
			<AccordionItem value="claude">
				<AccordionTrigger>
					<span className="flex items-center gap-3">
						<ConnectionIcon name="Claude" />
						Connect to Claude
					</span>
				</AccordionTrigger>
				<AccordionContent className="flex flex-col items-start gap-4">
					<Button asChild size="sm" variant="outline">
						<a
							href="https://claude.ai/customize/connectors"
							rel="noopener noreferrer"
							target="_blank"
						>
							Open Claude Connectors
							<ExternalLink data-icon="inline-end" />
						</a>
					</Button>
					<ol className="flex list-decimal flex-col gap-3 pl-5">
						<li>
							In Claude:{" "}
							<strong>Connectors → + Add → Add custom connector</strong>.
						</li>
						<li>
							Paste the Spendly link copied above, then select{" "}
							<strong>Continue</strong>. Check that the name is{" "}
							<strong>Spendly</strong>.
						</li>
						<li>
							Choose <strong>OAuth → Automatic registration (DCR) → Add</strong>
							.
						</li>
						<li>
							Select <strong>Connect</strong> if prompted. Sign in to Spendly,
							choose permissions, and select <strong>Allow</strong>.
						</li>
						<li>
							Return to your Claude chat:{" "}
							<strong>+ → Connectors → Spendly</strong>.
						</li>
					</ol>
					<p className="text-muted-foreground text-xs">
						On a work account, your admin may need to add Spendly first.
					</p>
					<Button asChild size="sm" variant="link">
						<a
							href="https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp"
							rel="noopener noreferrer"
							target="_blank"
						>
							Claude setup guide
							<ExternalLink data-icon="inline-end" />
						</a>
					</Button>
				</AccordionContent>
			</AccordionItem>
			<AccordionItem value="other">
				<AccordionTrigger>
					<span className="flex items-center gap-3">
						<ConnectionIcon name="Other" />
						Connect another AI app
					</span>
				</AccordionTrigger>
				<AccordionContent>
					<ol className="flex list-decimal flex-col gap-3 pl-5">
						<li>
							Open your app’s connections settings. It must support remote MCP
							and OAuth sign-in.
						</li>
						<li>
							Add a connection, paste the Spendly link copied above, and choose{" "}
							<strong>OAuth</strong>.
						</li>
						<li>
							Sign in to Spendly, choose permissions, and select{" "}
							<strong>Allow</strong>. Don’t paste a password or access token
							into the AI app.
						</li>
					</ol>
				</AccordionContent>
			</AccordionItem>
		</Accordion>
	);
}
