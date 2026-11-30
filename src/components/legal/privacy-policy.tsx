import Link from "next/link";
import { Ban, Bitcoin, Cookie, Link2, Mail, ShieldCheck, UserCheck, Users } from "lucide-react";
import { B, External, type GlanceItem, H3, LegalDocument, type LegalSection, legalLink, P, Pending, Status, UL, val } from "@/components/legal/legal-page";
import { PRIVACY_POLICY, privacyPolicyPublished } from "@/lib/legal/privacy";

/*
 * Sociotix Privacy Policy. Server-rendered; no client JavaScript.
 * Every statement reflects the current implementation (verified in
 * docs/legal/SOCIOTIX_PRIVACY_POLICY_REPORT.md). Features that aren't live say so.
 * Owner-only details come from src/lib/legal/privacy.ts and are never invented.
 */

export const PRIVACY_TITLE = "Privacy Policy | Sociotix";
export const PRIVACY_DESCRIPTION = "How Sociotix collects, uses, shares and protects your personal information, which cookies we use, how crypto payments are handled, and your privacy rights.";

const link = legalLink;

/** The privacy contact as a mailto link (or a marker if it isn't set). */
const privacyEmail = () => (PRIVACY_POLICY.privacyEmail ? <a href={`mailto:${PRIVACY_POLICY.privacyEmail}`} className={link}>{PRIVACY_POLICY.privacyEmail}</a> : <Pending>privacy contact email</Pending>);

/** Short name/purpose/duration rows for cookies and browser storage (a list, not a table). */
function StorageItem({ name, purpose, duration }: { name: React.ReactNode; purpose: string; duration: string }) {
  return (
    <div className="grid gap-1 border-b py-3 last:border-b-0 sm:grid-cols-[10rem_1fr] sm:gap-5">
      <dt className="font-medium text-foreground">{name}</dt>
      <dd className="text-[0.97rem] leading-relaxed text-foreground/80">
        {purpose} <span className="text-muted-foreground">{duration}</span>
      </dd>
    </div>
  );
}

function sections(): LegalSection[] {
  const p = PRIVACY_POLICY;
  return [
    {
      id: "who-we-are",
      title: "Who we are",
      short: "Sociotix is responsible for your personal information. This policy covers our website, dashboard and services.",
      body: (
        <>
          <P>
            Sociotix is a social media growth and marketing platform. The business responsible for your personal information is {val(p.controllerName, "legal business name")}
            {p.controllerAddress ? <>, {p.controllerAddress}</> : null}. Contact us about privacy at {privacyEmail()}.
          </P>
          <P>Some features aren&apos;t switched on yet. We label those and explain what will happen once they are.</P>
        </>
      ),
    },
    {
      id: "information-we-collect",
      title: "What we collect",
      short: "What you give us, payment details you submit, and basic technical information to keep accounts secure.",
      body: (
        <>
          <UL>
            <li>
              <B>Account:</B> your name, email and password (stored only as a secure hash), plus any profile details and settings you add, such as country, business name or time zone.
            </li>
            <li>
              <B>What you enter:</B> order details (such as the link a service is for), support messages, drafts, plans and automations.
            </li>
            <li>
              <B>Crypto payments:</B> the coin, network, amount and rate, the transaction ID, any screenshot you upload, and the payment&apos;s public blockchain record, including the sending wallet address.
            </li>
            <li>
              <B>Wallet and purchases:</B> every balance change, order and digital product you buy.
            </li>
            <li>
              <B>Security:</B> your sign-in sessions (browser type and IP address), two-step verification keys, a log of important account actions, and short-lived counters that stop abuse.
            </li>
            <li>
              <B>Referrals:</B> your referral code and who referred you. Referral rewards are switched off.
            </li>
          </UL>
          <P>We never collect card numbers, bank logins, or wallet private keys or recovery phrases.</P>

          <H3 id="cookies">Cookies</H3>
          <P>Essential cookies keep you signed in. Analytics cookies are optional and only set if you accept them.</P>
          <dl className="mt-2">
            <StorageItem name={<code className="text-[0.9em]">sv_session</code>} purpose="Keeps you signed in." duration="Up to 30 days; ends after 7 days of inactivity." />
            <StorageItem name={<code className="text-[0.9em]">sv_staff</code>} purpose="Keeps Sociotix staff signed in to the admin area." duration="Up to 12 hours; ends after 30 minutes of inactivity." />
            <StorageItem name="Browser storage" purpose="Remembers your theme, your analytics choice and unfinished forms, on your own device." duration="Until you clear it." />
            <StorageItem name={<code className="text-[0.9em]">_ga, _ga_*</code>} purpose="Optional Google Analytics (via Google Tag Manager), only if you accept." duration="Up to 2 years, or until you reject analytics." />
          </dl>
          <P>
            Analytics runs only on public pages, never in your dashboard, the admin area or sign-in pages. Google receives the page address (without query strings), the page title and technical details such as browser and approximate location, never your name, email or payment details. It isn&apos;t used for advertising. A Global Privacy Control signal counts as a rejection, and you can change your choice any time with &ldquo;Cookie settings&rdquo; at the bottom of public pages. See the{" "}
            <External href="https://policies.google.com/privacy">Google Privacy Policy</External>.
          </P>
        </>
      ),
    },
    {
      id: "how-we-use-information",
      title: "How we use it",
      short: "To run your account, payments and orders, keep Sociotix safe, and meet legal duties. Never sold, never for advertising.",
      body: (
        <>
          <P>We use your information to:</P>
          <UL>
            <li>run your account and the features you use;</li>
            <li>check and credit payments, and deliver orders and digital products;</li>
            <li>answer support requests and send account, security and order emails;</li>
            <li>keep Sociotix secure and prevent fraud, abuse and money laundering;</li>
            <li>meet legal, tax and accounting duties.</li>
          </UL>
          <P>
            Where the law requires a legal basis, we rely on our <B>contract</B> with you, our <B>legitimate interests</B> (such as security), <B>legal obligations</B> (such as financial records) and your <B>consent</B> (such as analytics cookies or connecting a social account), which you can withdraw at any time.
          </P>
        </>
      ),
    },
    {
      id: "sharing",
      title: "Who we share it with",
      short: "Only providers that help us run Sociotix, platforms you connect, and authorities when the law requires. We never sell it.",
      body: (
        <>
          <UL>
            <li>
              <B>Service providers:</B> hosting, database and email delivery, and suppliers that fulfil orders (they get only what an order needs, such as the target link and quantity).
            </li>
            <li>
              <B>Blockchain and price data services:</B> to check a crypto payment we look up its transaction ID, and to quote a price we fetch exchange rates. They don&apos;t receive your name or email.
            </li>
            <li>
              <B>Social platforms you connect</B>, to authorise the connection.
            </li>
            <li>
              <B>Authorities</B>, when the law requires it or to protect people&apos;s safety, and a <B>buyer</B> if Sociotix is ever sold (we&apos;d tell you first).
            </li>
          </UL>
          <P>Our providers may process information in other countries. Where the law requires it, we use recognised safeguards such as standard contractual clauses.</P>
        </>
      ),
    },
    {
      id: "social-connections",
      title: "Connected social accounts and YouTube",
      short: "Connections are read-only, we never see your social passwords, and you can disconnect any time.",
      body: (
        <>
          <P>
            <Status live={false}>Switching on per platform</Status>
            When you connect Instagram, Facebook Pages, TikTok, YouTube, X or LinkedIn, you sign in on the platform&apos;s own page. We store your profile name and link, the permissions you gave, figures the platform shares (such as followers) and encrypted access keys. Access is read-only: we can&apos;t post, message or run ads. When you disconnect, we delete the access keys straight away.
          </P>

          <H3 id="google-user-data">YouTube and Google user data</H3>
          <P>
            <Status live={false}>Not active yet</Status>
            When YouTube connections launch, Sociotix will use YouTube API Services as follows:
          </P>
          <UL>
            <li>
              <B>What we access:</B> read-only access (<code className="text-[0.88em]">youtube.readonly</code>) to your channel name and link, subscriber count, video count and total views. We can&apos;t upload, edit, comment or delete.
            </li>
            <li>
              <B>Why and how:</B> only to show your channel in your Sociotix workspace, to you. Access keys are encrypted. The data is never sold, used for advertising or sent to AI providers, and people at Sociotix see it only if you ask for help, for security, or where the law requires.
            </li>
            <li>
              <B>Sharing:</B> none, except providers that run Sociotix for us (such as hosting) or where the law requires.
            </li>
            <li>
              <B>Deletion:</B> we refresh or delete stored YouTube data at least every 30 days. Disconnect in Sociotix and we delete it within 7 days. Remove our access in your <External href="https://security.google.com/settings/security/permissions">Google security settings</External> and we delete it within 30 days. You can also email {privacyEmail()} and we&apos;ll delete it within 7 days.
            </li>
          </UL>
          <P>
            Connecting YouTube means you agree to the <External href="https://www.youtube.com/t/terms">YouTube Terms of Service</External>, and Google&apos;s use of your data is covered by the <External href="https://policies.google.com/privacy">Google Privacy Policy</External>. Sociotix&apos;s use and transfer of information received from Google APIs will adhere to the{" "}
            <External href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</External>, including the Limited Use requirements. Sociotix isn&apos;t affiliated with or endorsed by Google or YouTube.
          </P>
        </>
      ),
    },
    {
      id: "ai-tools",
      title: "AI tools",
      short: "Not active yet. When they launch, personal details are removed first and your requests aren't stored.",
      body: (
        <P>
          <Status live={false}>Not active yet</Status>
          When AI tools launch, we&apos;ll remove emails, phone and card numbers and secrets from your request before it goes to the AI provider (which we&apos;ll name here first). We won&apos;t store what you type or what&apos;s generated, only usage counts for daily limits. AI can&apos;t post, order or move money, and never receives your connected-account data.
        </P>
      ),
    },
    {
      id: "security-and-retention",
      title: "Security and how long we keep it",
      short: "Strong safeguards, and we keep information only as long as needed.",
      body: (
        <>
          <UL>
            <li>Passwords and sessions are hashed; two-step verification keys and access keys are encrypted; sign-in cookies are protected from scripts and cross-site use.</li>
            <li>Staff use two-step verification, access is limited by role, and important actions are logged. Payment screenshots are private and seen only by our payments team.</li>
            <li>If a breach affects you, we&apos;ll tell you and the authorities where the law requires.</li>
          </UL>
          <P>
            <B>Retention:</B> account data while your account is open; financial records (payments, screenshots, wallet and orders) as long as tax and accounting laws require; support and security records only as long as needed. When you close your account, we delete or anonymise the rest. To close it, email {privacyEmail()}.
          </P>
        </>
      ),
    },
    {
      id: "children",
      title: "Children",
      short: "All ages are welcome. Where the law requires it, a parent or guardian must be involved.",
      body: (
        <P>
          We don&apos;t set a minimum age, and we don&apos;t currently check ages or record parental consent. In some places (for example under 13 in the US and UK, or under 13 to 16 in parts of Europe) a parent or guardian must agree before a child shares personal information; if that applies, please use Sociotix with them. Parents can email {privacyEmail()} to see, correct or delete their child&apos;s information, and if we learn we hold a child&apos;s information without required consent, we&apos;ll delete it.
        </P>
      ),
    },
    {
      id: "your-rights",
      title: "Your rights and contact",
      short: "You can see, correct, delete or download your information. Email us to ask.",
      body: (
        <>
          <P>
            Depending on where you live, you can ask to see, correct, delete or download your information, or object to or limit some uses. Email {privacyEmail()}; we may need to confirm it&apos;s you, and we&apos;ll reply within the time the law requires. You can also complain to your local data protection authority.
          </P>
          <P>The date at the top shows the current version. We&apos;ll tell you by email or in your dashboard before significant changes take effect.</P>
          <div id="contact" className="mt-8 rounded-2xl border bg-card p-6 shadow-[0_18px_40px_-34px_rgb(112_71_235/0.5)] sm:p-7 dark:bg-white/[0.03]">
            <div className="flex items-start gap-4">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#b9a6ff]">
                <Mail className="size-5" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="font-heading text-[1.1rem] font-bold">Privacy questions and requests</p>
                <dl className="mt-3 space-y-2 text-[0.98rem] leading-relaxed text-foreground/80">
                  <div>
                    <dt className="inline font-semibold text-foreground">Email: </dt>
                    <dd className="inline">{privacyEmail()}</dd>
                  </div>
                  <div>
                    <dt className="inline font-semibold text-foreground">Business: </dt>
                    <dd className="inline">{val(p.controllerName, "legal business name")}</dd>
                  </div>
                  {p.controllerAddress ? (
                    <div>
                      <dt className="inline font-semibold text-foreground">Address: </dt>
                      <dd className="inline">{p.controllerAddress}</dd>
                    </div>
                  ) : null}
                </dl>
                <p className="mt-4 text-[0.9rem] leading-relaxed text-muted-foreground">
                  For help with orders or your account, the{" "}
                  <Link href="/help" className={link}>
                    Help Center
                  </Link>{" "}
                  is the fastest route.
                </p>
              </div>
            </div>
          </div>
        </>
      ),
    },
  ];
}

/** The top-of-page summary: the essentials in one glance, each linking to the full detail. */
const GLANCE: GlanceItem[] = [
  { icon: Ban, text: "We never sell your information or use it for advertising.", href: "#how-we-use-information" },
  { icon: Cookie, text: "Essential cookies only, unless you accept analytics.", href: "#cookies" },
  { icon: Bitcoin, text: "Crypto payments: we keep the transaction details, never your private keys.", href: "#information-we-collect" },
  { icon: Link2, text: "Social connections are read-only. Disconnect any time.", href: "#social-connections" },
  { icon: UserCheck, text: "See, correct, delete or download your information.", href: "#your-rights" },
  { icon: Users, text: "All ages welcome, with a parent where the law requires.", href: "#children" },
];

export function PrivacyPolicy() {
  return (
    <LegalDocument
      label="Legal"
      icon={ShieldCheck}
      title="Privacy"
      accent="Policy"
      intro="What happens to your information at Sociotix, in plain English: what we collect, why, who helps us handle it, and how you stay in control."
      lastUpdated={PRIVACY_POLICY.lastUpdated}
      published={privacyPolicyPublished()}
      reviewNote="This version isn't indexed, linked or served in production until it's approved and the privacy contact is confirmed to be working."
      contentsLabel="Privacy Policy"
      glance={{ title: "Privacy at a glance", items: GLANCE }}
      sections={sections()}
    />
  );
}
