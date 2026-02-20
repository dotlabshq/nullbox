import { signIn } from "@/lib/auth";
import { Header } from "@/components/header";

export default function SignInPage() {
  const hasGoogle = !!process.env.AUTH_GOOGLE_ID;
  const hasGithub = !!process.env.AUTH_GITHUB_ID;
  const hasOidc = !!process.env.AUTH_OIDC_ISSUER;

  const hasAnyProvider = hasGoogle || hasGithub || hasOidc;

  return (
    <main className="min-h-screen bg-nb-bg flex flex-col items-center justify-start py-12 px-4">
      <div className="relative w-full max-w-md animate-fade-up">
        <div
          className="bg-nb-bg border border-[#1e1e1e] rounded-sm p-8"
          style={{ boxShadow: "0 32px 64px -16px rgba(0,0,0,0.8)" }}
        >
          <Header />

          <div className="text-center mb-8">
            <p className="text-base font-light text-nb-text mb-1">
              Sign in
            </p>
            <p className="font-mono text-xs text-nb-text-muted">
              Higher upload limits · File history · API access
            </p>
          </div>

          {!hasAnyProvider && (
            <div className="border border-[rgba(255,170,0,0.2)] bg-[#1a0f00] rounded-sm p-4 text-center">
              <p className="font-mono text-xs text-nb-warning">
                No SSO providers configured.
              </p>
              <p className="font-mono text-[10px] text-nb-text-muted mt-1">
                Set AUTH_GOOGLE_ID, AUTH_GITHUB_ID, or AUTH_OIDC_ISSUER in your env.
              </p>
            </div>
          )}

          <div className="space-y-3">
            {hasGoogle && (
              <form
                action={async () => {
                  "use server";
                  await signIn("google");
                }}
              >
                <button
                  type="submit"
                  className="w-full border border-[#1e1e1e] hover:border-[#2a2a2a] text-nb-text-dim hover:text-nb-text font-mono text-xs py-3 rounded-sm transition-colors"
                >
                  Continue with Google
                </button>
              </form>
            )}

            {hasGithub && (
              <form
                action={async () => {
                  "use server";
                  await signIn("github");
                }}
              >
                <button
                  type="submit"
                  className="w-full border border-[#1e1e1e] hover:border-[#2a2a2a] text-nb-text-dim hover:text-nb-text font-mono text-xs py-3 rounded-sm transition-colors"
                >
                  Continue with GitHub
                </button>
              </form>
            )}

            {hasOidc && (
              <form
                action={async () => {
                  "use server";
                  await signIn("oidc");
                }}
              >
                <button
                  type="submit"
                  className="w-full border border-[#1e1e1e] hover:border-[#2a2a2a] text-nb-text-dim hover:text-nb-text font-mono text-xs py-3 rounded-sm transition-colors"
                >
                  Continue with {process.env.AUTH_OIDC_NAME ?? "SSO"}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
