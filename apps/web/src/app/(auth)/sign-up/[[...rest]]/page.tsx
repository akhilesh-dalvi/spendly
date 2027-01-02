import { SignUp } from "@clerk/nextjs";
import Link from "next/link";
import { AuthForm, AuthFormSkeleton } from "@/components/auth-form";
import { AuthPage } from "@/components/auth-page";
import { authFormAppearance } from "@/lib/auth-form-appearance";

const FIELDS = ["email", "password"] as const;

export default function SignUpPage() {
	return (
		<AuthPage
			footer={
				<p className="mt-4 text-center text-muted-foreground text-xs">
					Read our{" "}
					<Link
						className="underline underline-offset-4 hover:text-foreground"
						href="/terms"
					>
						Terms
					</Link>{" "}
					and{" "}
					<Link
						className="underline underline-offset-4 hover:text-foreground"
						href="/privacy"
					>
						Privacy Policy
					</Link>
					.
				</p>
			}
			hasSteps
		>
			<AuthForm fields={FIELDS}>
				<SignUp
					appearance={authFormAppearance}
					fallback={<AuthFormSkeleton fields={FIELDS} />}
				/>
			</AuthForm>
		</AuthPage>
	);
}
