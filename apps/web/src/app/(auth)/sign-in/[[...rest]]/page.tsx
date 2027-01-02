import { SignIn } from "@clerk/nextjs";
import { AuthForm, AuthFormSkeleton, FocusField } from "@/components/auth-form";
import { AuthPage } from "@/components/auth-page";
import { authFormAppearance } from "@/lib/auth-form-appearance";

const FIELDS = ["email"] as const;

export default function SignInPage() {
	return (
		<AuthPage>
			<AuthForm fields={FIELDS}>
				<SignIn
					appearance={authFormAppearance}
					fallback={<AuthFormSkeleton fields={FIELDS} />}
				/>
				<FocusField selector="main input[name=identifier]" />
			</AuthForm>
		</AuthPage>
	);
}
