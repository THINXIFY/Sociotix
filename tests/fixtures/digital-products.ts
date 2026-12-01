/* Test data only: the former concept listings, kept so the marketplace helpers and pages stay covered. Never shipped. */
import { type CoverTone, DIGITAL_CATEGORIES, type DigitalCategoryId, type DigitalProduct, type ProductType } from "@/lib/digital-products";

const TONES: CoverTone[] = ["violet", "graphite", "lime"];

/** Covers rotate through the three brand colourways so neighbouring products look different. */
const seen: Partial<Record<DigitalCategoryId, number>> = {};
const concept = (id: string, category: DigitalCategoryId, type: ProductType, title: string, description: string, includes: string[], featured = false): DigitalProduct => {
  const n = (seen[category] = (seen[category] ?? -1) + 1);
  return { id, title, category, type, description, includes, price: { kind: "unset" }, tone: TONES[(DIGITAL_CATEGORIES.findIndex((c) => c.id === category) + n) % 3], source: "concept", ...(featured ? { featured } : {}) };
};

/** One or two sample products per built-in category, for exercising the marketplace helpers and pages. */
export const SAMPLE_PRODUCTS: DigitalProduct[] = [
  concept("carousel-storytelling", "social-templates", "Template", "Carousel Storytelling Templates", "Editable slide layouts for explaining one idea per swipe.", ["Cover, content and closing slide layouts", "Light and dark colourways", "Editable text and colour styles"], true),
  concept("launch-week-posts", "social-templates", "Template", "Launch Week Post Pack", "Matching announcement, teaser and countdown post layouts for a product launch.", ["Teaser and countdown layouts", "Announcement and thank-you posts", "Square and portrait sizes"]),
  concept("caption-prompt-library", "ai-prompts", "Prompt pack", "Caption Prompt Library", "Prompts to adapt for captions across tones, platforms and post types.", ["Prompts grouped by goal and tone", "Fill-in-the-blank brief templates", "Notes on editing AI drafts"], true),
  concept("repurposing-workflow", "ai-prompts", "Toolkit", "Content Repurposing Workflow", "A step-by-step routine for turning one post into several formats.", ["Step-by-step workflow checklist", "Prompts for each format", "A tracking sheet"]),
  concept("creator-landing-page", "web-templates", "Template", "Creator Landing Page Template", "A clean one-page layout for introducing yourself and linking your work.", ["Hero, about and links sections", "Light and dark themes", "Responsive layout notes"]),
  concept("saas-pricing-page", "web-templates", "Template", "SaaS Pricing Page Template", "A plan-comparison layout with a simple FAQ section.", ["Plan comparison table", "FAQ and call-to-action blocks", "Mobile layout"]),
  concept("brand-starter-kit", "branding", "Toolkit", "Brand Starter Kit", "Colour, type and logo-usage page layouts for a small brand.", ["Colour and type specimen pages", "Logo-usage guide layout", "Editable brand one-pager"]),
  concept("social-profile-set", "branding", "Template", "Social Profile Design Set", "Matching avatar, highlight-cover and banner designs.", ["Avatar and banner layouts", "Highlight cover set", "Editable colours"]),
  concept("content-planning-handbook", "ebooks", "Guide", "The Content Planning Handbook", "A practical guide to planning a month of posts without burning out.", ["Planning method, step by step", "Worked examples", "Printable checklists"]),
  concept("first-90-days", "ebooks", "Guide", "First 90 Days on Social", "A calm roadmap for building a posting habit from scratch.", ["Week-by-week focus areas", "Simple routines", "Review prompts"]),
  concept("monthly-content-calendar", "planners", "Planner", "Monthly Content Calendar", "A balanced monthly planner for themes, formats and posting days.", ["Month-at-a-glance view", "Theme and format planner", "Weekly review sheet"], true),
  concept("campaign-workbook", "planners", "Planner", "Campaign Planning Workbook", "A guided workbook for planning a campaign from goal to wrap-up.", ["Goal and audience pages", "Content schedule", "Results review"]),
  concept("faq-chatbot-starter", "ai-agents", "Agent", "Customer FAQ Chatbot Starter", "A starter configuration for answering common customer questions.", ["Starter instructions", "Example question set", "Handover-to-a-person notes"]),
  concept("reply-assistant", "ai-agents", "Agent", "Social Reply Assistant", "A starting setup for drafting polite replies to comments and messages.", ["Reply tone guide", "Draft-and-review flow", "Escalation checklist"]),
  concept("image-prompt-toolkit", "creative-toolkits", "Toolkit", "AI Image Prompt Toolkit", "Building blocks for describing the visuals you want.", ["Style and lighting vocabulary", "Prompt structure guide", "Example briefs"]),
  concept("video-idea-toolkit", "creative-toolkits", "Toolkit", "Short-Video Idea Toolkit", "Prompts and formats for planning short videos.", ["Hook and format prompts", "Shot-list template", "Idea backlog sheet"]),
];
