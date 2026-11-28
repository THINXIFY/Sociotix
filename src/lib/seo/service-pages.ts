import { CATALOG_TOTALS, PLATFORM_BY_ID, PLATFORMS, type Platform } from "@/lib/catalog";

/*
 * SEO-02: copy for the public service pages (/services and /services/<platform>).
 *
 * One page per catalog platform. Each page lists that platform's real services from lib/catalog.ts, so no two pages
 * share a body, and the copy below adds what only that page can say: what the numbers mean on that platform and the
 * questions people ask about it. Rules for everything in this file:
 *  - describe how Sociotix works today (orders reviewed by a person, public link only, wallet, no guarantees);
 *  - never promise results, retention, speed, rankings or "real/organic" audiences;
 *  - never claim ordering is open: the page reads availability from the database and says so;
 *  - target phrases appear where they read naturally, never as keyword lists.
 * The keyword research behind each title is in docs/seo/SEO_02_REPORT.md.
 */

export const SERVICES_PATH = "/services";
export const servicePagePath = (platformId: string) => `${SERVICES_PATH}/${platformId}`;

export interface ServicePageCopy {
  /** <title>, at most about 62 characters. */
  title: string;
  /** Meta description, about 140–160 characters. */
  description: string;
  h1: string;
  /** Two or three sentences shown under the H1: what the page covers, in plain words. */
  intro: string;
  /** "What the numbers mean on <platform>": short, factual notes about the metrics this catalog covers. */
  notes: { title: string; body: string }[];
  /** Questions specific to this platform, answered on the page (and in FAQPage JSON-LD, word for word). */
  faq: { q: string; a: string }[];
}

const COPY: Record<string, ServicePageCopy> = {
  instagram: {
    title: "Instagram SMM Panel: Followers, Likes & Reels Views | Sociotix",
    description: "Instagram services in one catalog: followers, post likes, Reels and story views, comments, saves, shares and ad campaigns. Public link only, never your password.",
    h1: "Instagram services: followers, likes, Reels views and more",
    intro: "Every Instagram service Sociotix lists, from profile followers to Reels views, story reactions and ad campaigns run in Meta's own ads manager. Each one needs only a public link to your profile or post, and every order is checked by a person before work starts.",
    notes: [
      { title: "Reels, video and story views are separate services", body: "The catalog lists Reels views, video views and story views as different services, each applied to one link. Pick the one that matches the format you posted." },
      { title: "Saves and shares are their own signals", body: "Likes, saves and shares are counted separately on a post. The catalog keeps them apart so you can order exactly the action you want, rather than a mixed bundle." },
      { title: "Your profile must be public", body: "Services work from a public profile or post link. Private accounts can't receive delivery, and Sociotix never asks for your Instagram login." },
    ],
    faq: [
      { q: "Do I need to give Sociotix my Instagram password?", a: "No. Instagram services only need a public link to your profile, post or Reel. Sociotix never asks for your password or login codes, in orders or in support." },
      { q: "What's the difference between Instagram Reels views and video views?", a: "Reels views apply to a Reel; video views apply to other Instagram video posts. They're listed as separate services so each order matches the format of the post you link." },
      { q: "Can I promote my Instagram profile with official ads?", a: "Yes. Instagram Advertising Campaigns run inside Meta's official ads manager, with the targeting, budget and creative you approve before launch. Results come from Meta's own ad metrics." },
    ],
  },
  facebook: {
    title: "Facebook SMM Services: Page Likes, Followers & Reels | Sociotix",
    description: "Facebook page followers and likes, post reactions, comments and shares, video and Reels views, plus event, group and page promotion. Reviewed before work starts.",
    h1: "Facebook services for pages, posts, Reels and events",
    intro: "Facebook services for pages, posts, videos, Reels, events and groups, listed in one place. Engagement services need a public link; promotion and advertising run through Meta's own tools with a budget and creative you approve.",
    notes: [
      { title: "Page likes and page followers aren't the same", body: "On a Facebook page, a like and a follow are different actions: people can follow without liking. The catalog lists both, so you can choose the number you want to grow." },
      { title: "Reactions include more than likes", body: "Post reactions cover the full set (Like, Love, Care and the rest), while post likes are the Like reaction only. Choose reactions if you want a mix." },
      { title: "Events and groups use promotion, not engagement", body: "Event and group services are promotion campaigns: they reach people through disclosed placements or official tools rather than adding numbers directly." },
    ],
    faq: [
      { q: "What's the difference between Facebook page likes and page followers?", a: "A page like says someone likes your page; a follow means your posts can appear in their feed. People can follow without liking, so the two counts differ and are sold as separate services." },
      { q: "Can Sociotix promote a Facebook event or group?", a: "Yes, as promotion campaigns. Facebook Event Promotion and Group Promotion use official promotion tools and clearly disclosed placements, and reach isn't guaranteed." },
      { q: "Do Facebook services work on personal profiles?", a: "Engagement services work on public posts and pages you link to. Page-only services, such as page likes and page followers, need a public Facebook page." },
    ],
  },
  x: {
    title: "X (Twitter) Services: Followers, Likes, Reposts & Views | Sociotix",
    description: "X (formerly Twitter) services: followers, post likes, reposts, replies, post and video views, plus profile and post promotion through X Ads. Public link only.",
    h1: "X (Twitter) services: followers, likes, reposts and views",
    intro: "Services for X, formerly Twitter: followers, likes, reposts, replies and views on posts and videos, plus promotion and audience campaigns run through X's own ads tools. Each order needs a public link and is reviewed by a person first.",
    notes: [
      { title: "Post views are counted by X itself", body: "X shows a view count on every post. Post views and video views are separate services because X counts video plays on their own." },
      { title: "Reposts and replies are different actions", body: "A repost shares your post to someone's followers; a reply joins the conversation under it. Replies follow guidelines you set before delivery." },
      { title: "Promotion uses X Ads", body: "Profile and post promotion, and audience campaigns, run through X's official advertising tools with targeting and budget you approve." },
    ],
    faq: [
      { q: "Are X and Twitter services the same thing?", a: "Yes. Twitter was renamed X, and these services cover the same followers, likes, reposts, replies and views. You'll still see some people search for Twitter services." },
      { q: "Can I choose what replies say on my X post?", a: "Yes. X Post Replies follow guidelines you agree with us before delivery, such as tone and topics to avoid." },
      { q: "Does Sociotix need access to my X account?", a: "No. X services only need a public link to your profile or post. Sociotix never asks for your password." },
    ],
  },
  youtube: {
    title: "YouTube SMM Services: Subscribers, Views & Shorts | Sociotix",
    description: "YouTube channel subscribers, video and Shorts views, likes, comments and shares, plus live stream and channel promotion and Google Ads campaigns. No password needed.",
    h1: "YouTube services for channels, videos, Shorts and live streams",
    intro: "YouTube services for your channel, long videos, Shorts and live streams: subscribers, views, likes, comments and shares, plus promotion and Google Ads video campaigns. All you share is a public channel or video link.",
    notes: [
      { title: "Shorts and standard videos are separate services", body: "Shorts views and likes are listed separately from video views and likes, so each order matches the format of the video you link." },
      { title: "Subscribers belong to the channel", body: "Subscriber services apply to your channel link; view, like and comment services apply to a specific video link." },
      { title: "Advertising runs in Google Ads", body: "YouTube Advertising Campaigns run in Google Ads with targeting, budget and creative you approve, and results come from Google's own reporting." },
    ],
    faq: [
      { q: "Do YouTube views from Sociotix count towards monetisation?", a: "Sociotix doesn't promise that any service counts towards YouTube Partner Program thresholds. YouTube decides what it counts, so check its rules before ordering." },
      { q: "What's the difference between YouTube video views and Shorts views?", a: "Shorts views apply to a YouTube Short; video views apply to a standard video. They're separate services so each order matches the format of the video you link." },
      { q: "Can Sociotix promote a YouTube live stream?", a: "Yes. YouTube Live Stream Promotion is a promotion campaign planned around your stream date, using official tools and disclosed placements. Viewer numbers aren't guaranteed." },
    ],
  },
  tiktok: {
    title: "TikTok SMM Panel: Followers, Views, Likes & Favorites | Sociotix",
    description: "TikTok services: followers, video views, likes, comments, shares and favorites, plus profile, LIVE and TikTok Ads campaigns. Public video link only, reviewed by a person.",
    h1: "TikTok services: followers, views, likes and favorites",
    intro: "TikTok services for your profile, videos and LIVE: followers, views, likes, comments, shares and favorites, plus profile and LIVE promotion and campaigns in TikTok Ads Manager. Orders need only a public link.",
    notes: [
      { title: "Favorites are TikTok's saves", body: "When someone adds your video to their favorites, it's saved to their collection. TikTok Favorites is listed separately from likes and shares." },
      { title: "Views apply to one video", body: "View, like, comment, share and favorite services all apply to a single video link; followers apply to your profile." },
      { title: "LIVE promotion is planned ahead", body: "TikTok Live Promotion is a campaign scheduled around your LIVE, not a number added afterwards." },
    ],
    faq: [
      { q: "What are TikTok favorites?", a: "Favorites are TikTok's saves: a viewer adds your video to their favorites collection to watch later. TikTok shows the count on the video, next to likes, comments and shares." },
      { q: "Does my TikTok account need to be public?", a: "Yes. TikTok services work from a public profile or video link, and a private account can't receive delivery. Sociotix never asks for your login." },
      { q: "Can Sociotix run TikTok ads for me?", a: "Yes. TikTok Advertising Campaigns run in TikTok Ads Manager, with targeting, budget and creative you approve before launch." },
    ],
  },
  whatsapp: {
    title: "WhatsApp Channel Followers & Business Marketing | Sociotix",
    description: "WhatsApp channel followers and reactions, channel and Status promotion, Click-to-WhatsApp ads and opted-in marketing messages through the official WhatsApp Business Platform.",
    h1: "WhatsApp services for channels, Status and business messaging",
    intro: "Services for WhatsApp Channels and WhatsApp Business: channel followers and reactions, channel, Status and catalog promotion, Click-to-WhatsApp ads, and marketing messages sent through the official WhatsApp Business Platform to people who opted in.",
    notes: [
      { title: "Channels are one-way broadcasts", body: "A WhatsApp Channel lets followers see your updates and react to them; followers can't message the channel. Channel followers and reactions are separate services." },
      { title: "Messages go only to opted-in contacts", body: "Marketing and broadcast messages are sent through the official WhatsApp Business Platform, using approved templates, to contacts who agreed to hear from you." },
      { title: "Click-to-WhatsApp ads start a chat", body: "These ads run on Facebook and Instagram and open a WhatsApp conversation with your business when someone taps them." },
    ],
    faq: [
      { q: "How do WhatsApp channel followers work?", a: "Channel followers subscribe to your WhatsApp Channel's updates. The service needs your public channel link, and WhatsApp keeps followers' phone numbers hidden from you and from other followers." },
      { q: "Can Sociotix send WhatsApp messages to my customers?", a: "Only to contacts who opted in, through the official WhatsApp Business Platform with approved message templates. Sociotix doesn't send unsolicited messages or use bought contact lists." },
      { q: "What is a Click-to-WhatsApp ad?", a: "It's an ad on Facebook or Instagram that opens a WhatsApp chat with your business when tapped. Sociotix plans it with you and runs it through Meta's official ad tools." },
    ],
  },
  telegram: {
    title: "Telegram Channel Members, Group Members & Post Views | Sociotix",
    description: "Telegram services: channel and group members, post views, reactions, channel and group promotion and community advertising. Only a public link is needed, never a login code.",
    h1: "Telegram services for channels, groups and posts",
    intro: "Telegram services for public channels and groups: channel members, group members, post views and reactions, plus channel and group promotion and community advertising. Every order needs only a public t.me link.",
    notes: [
      { title: "Channels and groups are different", body: "A channel broadcasts to subscribers; a group lets members talk to each other. The catalog lists channel members and group members separately." },
      { title: "Post views are shown on every channel post", body: "Telegram displays a view count under each channel post, so post views apply to a single post link." },
      { title: "Never share a login code", body: "Telegram services work from a public link. Anyone asking for your login code or a QR scan is not acting for Sociotix." },
    ],
    faq: [
      { q: "What's the difference between Telegram channel members and group members?", a: "Channel members subscribe to a broadcast channel; group members join a chat where everyone can post. Each is a separate service with its own public link." },
      { q: "Does Sociotix need my Telegram login code?", a: "No. Telegram services only need a public t.me link to your channel, group or post. Never share a login code or QR code with anyone." },
      { q: "Can Sociotix promote a Telegram channel?", a: "Yes. Telegram Channel Promotion and Community Advertising use clearly disclosed placements in relevant communities. Member numbers from promotion aren't guaranteed." },
    ],
  },
  linkedin: {
    title: "LinkedIn Company Page Followers & Post Engagement | Sociotix",
    description: "LinkedIn services for profiles and company pages: followers, post likes, reactions, comments, shares and views, plus page promotion and LinkedIn Ads campaigns.",
    h1: "LinkedIn services for profiles, company pages and posts",
    intro: "LinkedIn services for personal profiles and company pages: followers, post likes, reactions, comments, shares and views, plus company page promotion and B2B campaigns in LinkedIn Campaign Manager.",
    notes: [
      { title: "Profiles and company pages are separate", body: "Followers on a personal profile and followers on a company page are counted separately, so they're separate services with different links." },
      { title: "Comments follow your guidelines", body: "LinkedIn comments are professional and visible to your network. Comment services follow guidelines you agree before delivery." },
      { title: "B2B targeting runs in Campaign Manager", body: "LinkedIn Advertising Campaigns use LinkedIn's own targeting, such as job title, industry and company size, with budget and creative you approve." },
    ],
    faq: [
      { q: "Can Sociotix grow followers on a LinkedIn company page?", a: "Yes. LinkedIn Company Page Followers is listed as its own service and needs your public company page link. Profile followers are a separate service." },
      { q: "What's the difference between LinkedIn post likes and reactions?", a: "Likes are the Like reaction only; reactions cover LinkedIn's full set, such as Celebrate, Support, Love, Insightful and Funny." },
      { q: "Can Sociotix run LinkedIn ads?", a: "Yes. LinkedIn Advertising Campaigns run in LinkedIn Campaign Manager with targeting, budget and creative you approve. Results come from LinkedIn's own reporting." },
    ],
  },
  pinterest: {
    title: "Pinterest Followers, Pin Saves & Pin Promotion | Sociotix",
    description: "Pinterest services: profile followers, pin saves and engagement, pin and profile promotion and Pinterest Ads campaigns. Needs only a public profile or pin link.",
    h1: "Pinterest services for profiles, pins and boards",
    intro: "Pinterest services for your profile and pins: followers, pin saves and engagement, plus pin and profile promotion and campaigns in Pinterest Ads. Each order needs a public profile or pin link.",
    notes: [
      { title: "Saves are Pinterest's key action", body: "Saving a pin adds it to someone's board, which is how pins travel on Pinterest. Pin saves are listed separately from other pin engagement." },
      { title: "Pins stay discoverable for a long time", body: "Pins are found through search and boards long after they're posted, so promotion can be planned around evergreen content." },
      { title: "Ads use Pinterest's own tools", body: "Pinterest Advertising Campaigns run in Pinterest Ads with keyword and interest targeting you approve." },
    ],
    faq: [
      { q: "What are Pinterest pin saves?", a: "A save adds your pin to someone's board. Pinterest counts saves on each pin, and Pinterest Pin Saves is listed as its own service." },
      { q: "Can Sociotix promote my Pinterest profile?", a: "Yes. Pinterest Profile Promotion and Pin Promotion use official promotion tools and disclosed placements. Reach and follower numbers aren't guaranteed." },
      { q: "Do Pinterest services need a business account?", a: "Followers and pin engagement work from a public profile or pin link. Pinterest Ads campaigns need a Pinterest business account." },
    ],
  },
  snapchat: {
    title: "Snapchat Followers, Story & Spotlight Views | Sociotix",
    description: "Snapchat services: followers for public profiles, story views, Spotlight views and engagement, profile promotion and Snapchat Ads campaigns. No login needed.",
    h1: "Snapchat services for stories, Spotlight and public profiles",
    intro: "Snapchat services for public profiles, stories and Spotlight: followers, story views, Spotlight views and engagement, plus profile promotion and campaigns in Snapchat Ads Manager.",
    notes: [
      { title: "Followers need a public profile", body: "Snapchat followers apply to public profiles, which anyone can subscribe to. A personal friends-only account can't receive follower delivery." },
      { title: "Story views and Spotlight views differ", body: "Stories are shown to your followers for a limited time; Spotlight is Snapchat's public short-video feed. They're counted and sold separately." },
      { title: "Ads use Snapchat Ads Manager", body: "Snapchat Advertising Campaigns run in Snapchat's own ads tools with targeting and budget you approve." },
    ],
    faq: [
      { q: "What is Snapchat Spotlight?", a: "Spotlight is Snapchat's public feed of short videos, separate from stories. Spotlight views and engagement are listed as their own services." },
      { q: "Can I get Snapchat followers on a private account?", a: "No. Followers apply to public Snapchat profiles. A friends-only account can't be followed publicly." },
      { q: "Does Sociotix need my Snapchat login?", a: "No. Snapchat services work from a public profile or Spotlight link. Sociotix never asks for your password." },
    ],
  },
  twitch: {
    title: "Twitch Channel Followers & Live Stream Promotion | Sociotix",
    description: "Twitch services: channel followers, live stream and channel promotion and community campaigns with disclosed placements. Planned around your schedule, no login needed.",
    h1: "Twitch services for channels and live streams",
    intro: "Twitch services for streamers: channel followers, live stream promotion, channel promotion and community campaigns that reach relevant audiences through disclosed placements. Everything needs only your public channel link.",
    notes: [
      { title: "Followers belong to the channel", body: "Twitch followers apply to your channel link and are separate from people watching a stream at any moment." },
      { title: "Stream promotion is scheduled", body: "Live stream promotion is planned around your streaming schedule, so tell us your next stream date when you order." },
      { title: "Community campaigns are disclosed", body: "Community campaigns use clearly disclosed, rule-compliant placements in relevant communities." },
    ],
    faq: [
      { q: "Does Twitch live stream promotion add viewers?", a: "It promotes your stream to relevant audiences around your schedule. It doesn't add viewer counts directly, and the number of viewers isn't guaranteed." },
      { q: "Can Sociotix grow my Twitch followers?", a: "Twitch Channel Followers is listed as a service and needs only your public channel link. Sociotix never asks for your Twitch login." },
      { q: "What is a Twitch community campaign?", a: "A campaign that reaches relevant gaming and streaming communities with clearly disclosed placements, following each community's rules." },
    ],
  },
  discord: {
    title: "Discord Server Promotion & Community Growth | Sociotix",
    description: "Discord server promotion, community discovery, community advertising and growth campaigns with disclosed, rule-compliant placements. No bot access or login needed.",
    h1: "Discord services for server promotion and community growth",
    intro: "Discord services that help the right people find your server: server promotion, community discovery, community advertising and growth campaigns, all using clearly disclosed placements that follow each community's rules.",
    notes: [
      { title: "Promotion, not numbers", body: "Discord services are campaigns that bring your server to relevant audiences. They don't add members directly." },
      { title: "Your invite link is all we need", body: "Campaigns use your public invite link. Sociotix never asks for bot access, admin rights or your Discord login." },
      { title: "Placements are always disclosed", body: "Sponsored placements are labelled as such and follow the rules of the communities they appear in." },
    ],
    faq: [
      { q: "Does Sociotix add members to a Discord server?", a: "No. Discord services are promotion and discovery campaigns that reach relevant audiences. How many people join isn't guaranteed." },
      { q: "Does Sociotix need admin access to my Discord server?", a: "No. Campaigns only need your public invite link. Never give admin rights or a bot token to anyone promoting your server." },
      { q: "What is Discord community discovery?", a: "A campaign that helps your server appear in relevant community directories and placements, so people interested in your topic can find it." },
    ],
  },
  reddit: {
    title: "Reddit Post & Community Promotion, Reddit Ads | Sociotix",
    description: "Reddit services: community and post promotion, awareness campaigns and Reddit Ads, planned to follow each subreddit's rules with disclosed placements. Reach isn't guaranteed.",
    h1: "Reddit services for posts, communities and ads",
    intro: "Reddit services for communities and posts: community promotion, post promotion, awareness campaigns and Reddit Ads. Every campaign is planned around the rules of the subreddits involved and uses clearly disclosed placements.",
    notes: [
      { title: "Every subreddit has its own rules", body: "What's allowed varies by community, so campaigns are planned around each subreddit's rules before anything runs." },
      { title: "Promotion is disclosed", body: "Sponsored posts and placements are labelled. Sociotix doesn't sell votes or undisclosed posts." },
      { title: "Reddit Ads use Reddit's own targeting", body: "Reddit Advertising Campaigns run in Reddit Ads with community and interest targeting you approve." },
    ],
    faq: [
      { q: "Does Sociotix sell Reddit upvotes?", a: "No. Reddit services are disclosed promotion, awareness campaigns and Reddit Ads. Sociotix doesn't sell votes." },
      { q: "Can Sociotix promote a post in a specific subreddit?", a: "Where the subreddit's rules allow it. Campaigns are planned around each community's rules, and placements are always disclosed." },
      { q: "How do Reddit Ads campaigns work?", a: "They run in Reddit's official ads tools with community and interest targeting, budget and creative you approve. Results come from Reddit's own reporting." },
    ],
  },
  music: {
    title: "Spotify & SoundCloud Music Promotion | Sociotix",
    description: "Music promotion for artists: Spotify artist promotion, playlist pitching and ads, SoundCloud track and artist promotion, and music discovery campaigns. No fake streams.",
    h1: "Music promotion for Spotify, SoundCloud and new releases",
    intro: "Promotion services for artists and labels: Spotify artist promotion, playlist pitching and Spotify advertising, SoundCloud track and artist promotion, and discovery campaigns for new releases, using official ad tools and disclosed outreach.",
    notes: [
      { title: "Playlist pitching is outreach, not placement", body: "Pitching presents your track to relevant curators. Curators decide what they add, so placements aren't guaranteed." },
      { title: "No artificial streams", body: "Music services promote your release through official ads and disclosed outreach. Sociotix doesn't sell plays or streams." },
      { title: "Plan around your release date", body: "Campaigns work best when they're planned before release day, so add the release date when you order." },
    ],
    faq: [
      { q: "Does Sociotix sell Spotify streams?", a: "No. Music services use official ad tools and disclosed outreach to curators and creators. Sociotix doesn't sell plays or streams." },
      { q: "Is Spotify playlist pitching guaranteed?", a: "No. Pitching presents your track to relevant playlist curators, and each curator decides whether to add it." },
      { q: "Can Sociotix promote a SoundCloud track?", a: "Yes. SoundCloud Track Promotion and Artist Promotion use official promotion tools and disclosed outreach. Plays and followers aren't guaranteed." },
    ],
  },
  website: {
    title: "Website Traffic Campaigns & SEO Services | Sociotix",
    description: "Website promotion: traffic, search, display and retargeting campaigns, landing page promotion, and technical, local and content SEO, measured in your own analytics.",
    h1: "Website promotion: traffic campaigns and SEO",
    intro: "Services for your website: traffic, search, display and retargeting campaigns run through official ad platforms, landing page and referral promotion, and SEO work covering technical audits, local search and content.",
    notes: [
      { title: "Traffic comes from real ad platforms", body: "Traffic campaigns run on official ad networks with targeting you approve, and results show up in your own analytics." },
      { title: "SEO takes time", body: "Technical fixes, local SEO and content work improve how search engines understand your site, but rankings aren't guaranteed and usually change over weeks or months." },
      { title: "You keep control", body: "You approve budgets, landing pages and changes to your site before anything goes live." },
    ],
    faq: [
      { q: "Does Sociotix guarantee Google rankings?", a: "No. SEO services improve the technical health, local presence and content of your site, but no one can guarantee search rankings." },
      { q: "What does a technical SEO audit include?", a: "A review of how search engines crawl and index your site, covering speed, indexing, broken links, structured data and duplicate content, with a prioritised list of fixes." },
      { q: "Where does website traffic come from?", a: "Traffic campaigns run on official ad platforms, such as search and display networks, with targeting and budget you approve." },
    ],
  },
};

/** Questions every service page answers the same way (shown after the platform's own questions). */
export const SHARED_FAQ: { q: string; a: string }[] = [
  { q: "Are results guaranteed?", a: "No. Each service shows how it's delivered before you order, but outcomes such as retention, reach and timing depend on the platform and aren't guaranteed. Please make sure any service you order fits the rules of the platform you use it on." },
  { q: "When can I place an order?", a: "Each service becomes orderable once its pricing, supplier, fulfilment, payment and compliance checks are complete. Until then the page shows it as Ordering soon, and you can still create a free account and browse." },
];

export function servicePageCopy(platformId: string): ServicePageCopy | null {
  return Object.hasOwn(COPY, platformId) ? COPY[platformId] : null;
}

/** Every platform with a service page, in catalog order. A test checks this covers the whole catalog. */
export const SERVICE_PAGE_PLATFORMS: Platform[] = PLATFORMS.filter((p) => Object.hasOwn(COPY, p.id));
export const servicePlatform = (id: string): Platform | null => (Object.hasOwn(COPY, id) ? PLATFORM_BY_ID[id] ?? null : null);

/* ----------------------------------------- the /services hub ----------------------------------------- */

export const SERVICES_HUB = {
  title: `SMM Services for ${CATALOG_TOTALS.platforms} Social Platforms | Sociotix`,
  description: `All ${CATALOG_TOTALS.services} Sociotix social media services by platform: Instagram, TikTok, YouTube, Facebook, X, Telegram, WhatsApp, LinkedIn and more. What an SMM panel is, and how ordering works.`,
  h1: "Social media services for every major platform",
  intro: `Sociotix lists ${CATALOG_TOTALS.services} social media services across ${CATALOG_TOTALS.platforms} platforms, from followers and views to official ad campaigns and SEO. Pick a platform to see its services, what they mean and how ordering works.`,
  /** A short, direct definition, placed high on the page for search and AI answers. */
  definition: {
    q: "What is an SMM panel?",
    a: "An SMM panel (social media marketing panel) is an online dashboard where you order social media services, such as followers, likes, views or ad campaigns, for a profile or post, then track each order in one place. Sociotix is an SMM panel with a person reviewing every order before work starts, and it only ever needs a public link, never your password.",
  },
  faq: [
    { q: "What is an SMM panel?", a: "An SMM panel (social media marketing panel) is an online dashboard where you order social media services, such as followers, likes, views or ad campaigns, for a profile or post, then track each order in one place. Sociotix is an SMM panel with a person reviewing every order before work starts, and it only ever needs a public link, never your password." },
    { q: "Is it safe to use an SMM panel?", a: "Never give a panel your password or login codes: a trustworthy panel needs only a public link. Platforms set their own rules about engagement, so check that a service fits the rules of the platform you use it on. Sociotix shows how each service is delivered before you order and never promises results it can't control." },
    { q: "How are Sociotix prices shown?", a: "Metric services such as followers, likes and views are priced per 1,000; campaign services such as ads, promotion and SEO are quoted per campaign. A price is shown only once it's configured for a service. Sociotix never shows placeholder prices." },
    { q: "What happens after I place an order?", a: "A person on our team reviews the order before any work starts. You can follow it from Awaiting review to In progress to Completed, and if an order is cancelled or rejected, the full amount goes back to your wallet." },
    ...SHARED_FAQ.slice(1),
  ],
} as const;
