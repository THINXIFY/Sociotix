import Link from "next/link";
import { Ban, Bitcoin, FileCheck2, Mail, RotateCcw, Scale, UserCheck, Wallet } from "lucide-react";
import { B, External, type GlanceItem, H3, LegalContactCard, LegalDocument, type LegalSection, legalLink, P, Pending, Status, UL, val } from "@/components/legal/legal-page";
import { PRIVACY_PATH } from "@/lib/legal/privacy";
import { LEGAL_CONTACT, REFUNDS_ANCHOR, TERMS, termsPublished } from "@/lib/legal/terms";

/*
 * Sociotix Terms of Service. Server-rendered; no client JavaScript.
 * Rules mirror the implementation (order cancellation, wallet, crypto top-ups and held funds, digital products,
 * refunds review, AI not live) and the Help Center; see docs/legal/SOCIOTIX_TERMS_OF_SERVICE_REPORT.md.
 * Owner-only details render as "REQUIRES OWNER APPROVAL" until set in src/lib/legal/terms.ts.
 */

export const TERMS_TITLE = "Terms of Service | Sociotix";
export const TERMS_DESCRIPTION = "The rules for using Sociotix: your account, services and digital products, your wallet and crypto payments, refunds and cancellations, and acceptable use.";

const email = () => (LEGAL_CONTACT.email ? <a href={`mailto:${LEGAL_CONTACT.email}`} className={legalLink}>{LEGAL_CONTACT.email}</a> : <Pending>contact email</Pending>);
const privacy = (label = "Privacy Policy") => (
  <Link href={PRIVACY_PATH} className={legalLink}>
    {label}
  </Link>
);

function sections(): LegalSection[] {
  return [
    {
      id: "about",
      title: "About these terms",
      short: "By using Sociotix you agree to these terms and our Privacy Policy.",
      body: (
        <>
          <P>
            Sociotix is a social media growth and marketing platform. These terms are an agreement between you and {val(LEGAL_CONTACT.name, "business name")} (&ldquo;Sociotix&rdquo;, &ldquo;we&rdquo;). By creating an account or using Sociotix, you agree to them and to our {privacy()}. If you don&apos;t agree, please don&apos;t use Sociotix.
          </P>
          <P>Some features aren&apos;t switched on yet. We label those, and the terms for them apply once they&apos;re live.</P>
        </>
      ),
    },
    {
      id: "accounts",
      title: "Your account",
      short: "Keep your details accurate and your sign-in safe. You're responsible for your account.",
      body: (
        <UL>
          <li>Give accurate details and keep your password private. You&apos;re responsible for activity in your account.</li>
          <li>Tell us at {email()} straight away if you think someone else has used it.</li>
          <li>To close your account, email us.</li>
          <li id="age">
            <B>All ages are welcome.</B> Where the law requires it, a parent or guardian must agree to these terms for a younger user and is responsible for their use, including anything involving money.
          </li>
          <li>We may suspend or close an account that breaks these terms or is used unlawfully. Where appropriate, we&apos;ll tell you why.</li>
        </UL>
      ),
    },
    {
      id: "services",
      title: "Services, digital products and orders",
      short: "Read each listing before you buy. Results are never guaranteed, and you must follow each platform's rules.",
      body: (
        <UL>
          <li>Each service and digital product page explains what you get. A service can be ordered only when it shows a price and is marked ready to order.</li>
          <li>
            <B>Results aren&apos;t guaranteed.</B> Reach, retention and timing depend on the platform, which can change, limit or remove content and accounts at any time.
          </li>
          <li>Give correct details, such as the right link, and keep the profile or post public while an order is delivered.</li>
          <li>You&apos;re responsible for making sure what you order, and how you use it, follows the rules of the platform it&apos;s for.</li>
          <li>Digital products are for your own use. Don&apos;t share, resell or republish the files unless the product page says you may.</li>
          <li>We may decline an order, for example if details are missing or it would break these terms or a platform&apos;s rules.</li>
        </UL>
      ),
    },
    {
      id: "orders-and-payments",
      title: "Wallet and payments",
      short: "You pay from your Sociotix wallet. Top it up with crypto. Your balance can't be withdrawn as cash.",
      body: (
        <>
          <UL>
            <li>Orders and digital products are paid from your wallet balance, in US dollars. The price is shown before you confirm.</li>
            <li>Your balance can only be spent on Sociotix. It can&apos;t be withdrawn as cash or transferred to another account.</li>
            <li>Every wallet change is kept as a permanent record, which you can see in your dashboard.</li>
          </UL>
          <H3 id="crypto">Paying with crypto</H3>
          <UL>
            <li>
              We accept the coins and networks shown at checkout (such as USDT, BTC, ETH and BNB). <B>Send the exact amount, on the network shown, to the address shown, before the quote expires.</B>
            </li>
            <li>Then submit the transaction ID (and a screenshot if you like). We check the payment on the blockchain, and our team approves it before your wallet is credited at the quoted rate.</li>
            <li>
              <B>Crypto payments can&apos;t be reversed.</B> Coins sent on the wrong network or to the wrong address may be lost, and we can&apos;t recover them.
            </li>
            <li>If you send too much, too little, too late or a different coin, we hold the funds and review them. We then credit them to your wallet or return them to the sending address.</li>
            <li>
              <Status live={false}>Not active</Status>
              Bank transfers, cards and PayPal aren&apos;t available yet.
            </li>
          </UL>
        </>
      ),
    },
    {
      id: REFUNDS_ANCHOR,
      title: "Refunds and cancellations",
      short: "Cancel before work starts for a full refund to your wallet. After that, refunds are reviewed case by case.",
      body: (
        <>
          <UL>
            <li>
              <B>Before work starts:</B> cancel from your dashboard while an order is Awaiting review or Needs your information. The full amount returns to your wallet straight away. The same applies if we reject an order, or it fails, before work starts.
            </li>
            <li>
              <B>After work starts:</B> the order can&apos;t be cancelled from your dashboard. Open a support ticket linked to the order and we&apos;ll review it. Refunds at this stage aren&apos;t automatic.
            </li>
            <li>
              <B>Digital products:</B> files are available right after purchase, so sales are final. If a file doesn&apos;t work or isn&apos;t as described, contact support and we&apos;ll review it.
            </li>
            <li>
              <B>How refunds are paid:</B> approved refunds go to your Sociotix wallet, never more than you paid.
            </li>
          </UL>
          <P>
            Nothing here limits your rights under consumer law. For step-by-step help, see{" "}
            <Link href="/help/refunds-and-cancellations" className={legalLink}>
              How do refunds and cancellations work?
            </Link>
          </P>
        </>
      ),
    },
    {
      id: "acceptable-use",
      title: "Acceptable use",
      short: "Use Sociotix lawfully and fairly. Don't misuse it or harm others.",
      body: (
        <>
          <P>You must not:</P>
          <UL>
            <li>break the law, or help anyone else to;</li>
            <li>promote content, accounts or links you don&apos;t have the right to;</li>
            <li>harass, deceive or harm others, or promote hateful or violent content or sexual content involving minors;</li>
            <li>use Sociotix for fraud, spam, money laundering or stolen funds;</li>
            <li>infringe anyone&apos;s intellectual property or privacy;</li>
            <li>access accounts or systems without permission, get around security or limits, or disrupt the service;</li>
            <li>copy, scrape or resell Sociotix or its content without our written permission.</li>
          </UL>
          <P>If you do, we may cancel orders, suspend or close your account, and report illegal activity to the authorities.</P>
        </>
      ),
    },
    {
      id: "ai-and-third-parties",
      title: "AI tools and other services",
      short: "AI tools aren't live yet. Social platforms have their own terms, and we're not affiliated with them.",
      body: (
        <UL>
          <li>
            <Status live={false}>Not active yet</Status>
            When AI tools launch, check what they produce before you use it. You&apos;re responsible for what you publish.
          </li>
          <li>Social platforms such as Instagram, TikTok, YouTube, Facebook, X and LinkedIn have their own terms, which you must follow. Sociotix isn&apos;t affiliated with or endorsed by them, and isn&apos;t responsible for what they do.</li>
          <li>
            Connecting YouTube, once available, means you also agree to the <External href="https://www.youtube.com/t/terms">YouTube Terms of Service</External>.
          </li>
        </UL>
      ),
    },
    {
      id: "liability",
      title: "Liability and the law",
      short: "Sociotix is provided as is. Our liability is limited where the law allows, and your consumer rights aren't affected.",
      body: (
        <>
          <UL>
            <li>Sociotix is provided &ldquo;as is&rdquo;. We don&apos;t promise it will always be available or error-free, or that a service will achieve a particular result.</li>
            <li>Where the law allows, we aren&apos;t liable for indirect losses (such as lost profits or followers), and our total liability is limited to {val(TERMS.liabilityCap, "liability limit")}.</li>
            <li>Nothing here limits liability that the law doesn&apos;t allow us to limit, or your rights as a consumer.</li>
          </UL>
          <P>These terms are governed by {val(TERMS.governingLaw, "governing law and where disputes are heard")}. If you have a problem, please contact us first so we can try to fix it.</P>
        </>
      ),
    },
    {
      id: "changes-and-contact",
      title: "Changes and contact",
      short: "We'll tell you before significant changes take effect.",
      body: (
        <>
          <P>The date at the top shows the current version. We&apos;ll tell you by email or in your dashboard before significant changes take effect. If you keep using Sociotix after that, the new terms apply.</P>
          <LegalContactCard
            icon={Mail}
            title="Questions about these terms"
            footnote={
              <>
                For help with orders or your account, the{" "}
                <Link href="/help" className={legalLink}>
                  Help Center
                </Link>{" "}
                is the fastest route.
              </>
            }
          >
            <div>
              <dt className="inline font-semibold text-foreground">Email: </dt>
              <dd className="inline">{email()}</dd>
            </div>
            <div>
              <dt className="inline font-semibold text-foreground">Business: </dt>
              <dd className="inline">{val(LEGAL_CONTACT.name, "business name")}</dd>
            </div>
            {LEGAL_CONTACT.address ? (
              <div>
                <dt className="inline font-semibold text-foreground">Address: </dt>
                <dd className="inline">{LEGAL_CONTACT.address}</dd>
              </div>
            ) : null}
          </LegalContactCard>
        </>
      ),
    },
  ];
}

const GLANCE: GlanceItem[] = [
  { icon: UserCheck, text: "Keep your sign-in safe. All ages welcome, with a parent where the law requires.", href: "#accounts" },
  { icon: FileCheck2, text: "Read each listing before you buy. Results are never guaranteed.", href: "#services" },
  { icon: Wallet, text: "You pay from your wallet. The balance can't be withdrawn as cash.", href: "#orders-and-payments" },
  { icon: Bitcoin, text: "Crypto: send the exact amount on the right network. Transfers can't be reversed.", href: "#crypto" },
  { icon: RotateCcw, text: "Cancel before work starts for a full refund to your wallet.", href: `#${REFUNDS_ANCHOR}` },
  { icon: Ban, text: "Use Sociotix lawfully and follow each platform's rules.", href: "#acceptable-use" },
  { icon: Scale, text: "Your consumer rights aren't affected.", href: "#liability" },
];

export function TermsOfService() {
  return (
    <LegalDocument
      label="Legal"
      icon={FileCheck2}
      title="Terms of"
      accent="Service"
      intro="The rules for using Sociotix in plain English: what you can expect from us, what we expect from you, and how payments, refunds and cancellations work."
      lastUpdated={TERMS.lastUpdated}
      published={termsPublished()}
      reviewNote="These terms aren't indexed, linked or served in production until they're approved. Items marked as needing owner approval must be confirmed first."
      contentsLabel="Terms of Service"
      glance={{ title: "Terms at a glance", items: GLANCE }}
      sections={sections()}
    />
  );
}
