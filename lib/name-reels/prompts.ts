import "server-only";
import type { Gender, ThemeRow } from "@/lib/db/types";
import {
  buildCoverPrompt, buildCtaPrompt, buildMixedShotSpecs, buildPrompt, buildShotSpecs, coverShot, ctaShot, dealAges, dealProps,
  hashSeed, needsProp, pickSubject, randomSubject, seededRandom, splitProps, SUBJECT_AGES, type AgeChoice, type ShotSpec, type Subject,
} from "@/lib/planner";
import { activePack } from "@/packs";
import { toVertical, type ReelSlidePlan } from "./plan";

/** What the photo step needs from a slide: where it sits, its shot, its photo prompt (vertical) and its seed. */
export type ReelPhotoPlan = Pick<ReelSlidePlan, "position" | "kind" | "prompt" | "seed"> & { shot: string };

/** A slide's seed: stable per reel and position (a new picture changes it). */
export const slideSeed = (reelId: string, position: number) => hashSeed(`${reelId}|${position}`) || 1;

/**
 * The photo prompts of one reel: the hook (the front-card prompt), `count` name slides (the posts' shot lists, props
 * frames and children) and the closing slide (the closing-card prompt), each made vertical. Pure given its inputs.
 * `reelId` also seeds the choices, so the same reel always plans the same photos.
 */
export function reelPrompts(theme: ThemeRow, gender: Gender, age: AgeChoice, count: number, reelId: string): ReelPhotoPlan[] {
  const pack = activePack();
  const rng = seededRandom(hashSeed(`${reelId}|plan`));
  const randomAge = () => SUBJECT_AGES[Math.floor(rng() * SUBJECT_AGES.length)];
  const one = (): Subject => (age === "random" ? randomSubject(randomAge(), rng) : pickSubject(reelId, age));

  // The name slides: one child per frame on Random age (the ages dealt as a spread), else the reel's one child.
  let frames: { spec: ShotSpec; subject?: Subject }[];
  if (age === "random") {
    const ages = dealAges(count, rng);
    frames = buildMixedShotSpecs(count, ages, rng).map((f) => ({ spec: f.spec, subject: f.age ? randomSubject(f.age, rng) : undefined }));
  } else {
    const subject = pickSubject(reelId, age);
    frames = buildShotSpecs(count, subject.session, rng).map((spec) => ({ spec, subject }));
  }
  const heroes = dealProps(splitProps(theme.props), frames.filter((f) => needsProp(f.spec)).length, rng);
  let h = 0;
  const names: ReelPhotoPlan[] = frames.map(({ spec, subject }, k) => {
    const hero = needsProp(spec) ? heroes[h++] : undefined;
    return { position: k + 1, kind: "name", shot: spec.text, prompt: toVertical(buildPrompt(theme, spec.text, gender, subject, hero)), seed: slideSeed(reelId, k + 1) };
  });

  // The hook: the page's front-card pose when it has any (Name Nest has none: its first name shot opens the reel).
  const hookSubject = one();
  const poses = (pack.cards.cover?.poses ?? []).filter((p) => !p.places || p.places.includes("top"));
  let hook: ReelPhotoPlan;
  if (poses.length) {
    const pose = poses[hashSeed(`${reelId}|pose`) % poses.length];
    hook = { position: 0, kind: "hook", shot: coverShot(pose, hookSubject.session), prompt: toVertical(buildCoverPrompt(theme, gender, hookSubject, pose, "top")), seed: slideSeed(reelId, 0) };
  } else {
    const spec = frames[0]?.spec;
    hook = { position: 0, kind: "hook", shot: spec.text, prompt: toVertical(buildPrompt(theme, spec.text, gender, hookSubject)), seed: slideSeed(reelId, 0) };
  }

  const closingSubject = one();
  const closing: ReelPhotoPlan = {
    position: count + 1, kind: "closing", shot: ctaShot(closingSubject.session),
    prompt: toVertical(buildCtaPrompt(theme, gender, closingSubject)), seed: slideSeed(reelId, count + 1),
  };
  return [hook, ...names, closing];
}
