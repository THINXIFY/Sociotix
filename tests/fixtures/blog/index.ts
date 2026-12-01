/* Test data only: the former sample articles (no articles ship in src/content/blog any more). */
import type { BlogArticle } from "@/lib/blog";
import { article as chooseService } from "./choose-the-right-social-media-service";
import { article as planMonth } from "./plan-a-month-of-social-content";
import { article as captions } from "./write-captions-that-sound-like-you";

export const SAMPLE_ARTICLES: BlogArticle[] = [chooseService, captions, planMonth];
