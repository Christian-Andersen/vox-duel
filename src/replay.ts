import { PRESETS, type PresetId } from "./personas";
import type { DebateLine } from "./types";

export interface ReplayScript {
  id: PresetId | "generic";
  title: string;
  lines: readonly DebateLine[];
}

const SCRIPTS: Record<PresetId, ReplayScript> = {
  tabs: {
    id: "tabs",
    title: "Tabs vs. Spaces",
    lines: [
      {
        speaker: "pro",
        text: "Tabs are the only indentation choice that survives a change of preference. One keystroke sets your tab width, and the code looks right on every screen.",
      },
      {
        speaker: "con",
        text: "That sounds tidy until you meet a language where column alignment matters. Tabs push you toward guesswork and make diffs noisy when editors disagree.",
      },
      {
        speaker: "pro",
        text: "Diff noise is exactly the argument for tabs. One indentation character means one change, not four spaces pretending to be a structural decision.",
      },
      {
        speaker: "con",
        text: "Structural decisions are the point. Spaces render identically everywhere, including in code reviews, terminals, and that one colleague’s ancient editor.",
      },
      {
        speaker: "pro",
        text: "I would rather the editor adapt to the reader than force every reader into a fixed-width cage. Tabs are accessibility.",
      },
      {
        speaker: "con",
        text: "Accessibility is not a slider. It is predictable output. Spaces give you the same bytes on every machine, which is what collaboration demands.",
      },
      {
        speaker: "pro",
        text: "Every major editor supports tabs. The only people who see chaos are the ones who never configured their tools. That is a tooling failure, not a tab failure.",
      },
      {
        speaker: "con",
        text: "And every team inherits at least one person who never configures anything. Spaces work by default. That is not exciting, but it is why they win.",
      },
    ],
  },
  wall: {
    id: "wall",
    title: "Are LLMs hitting a wall?",
    lines: [
      {
        speaker: "pro",
        text: "We are told another trillion tokens will fix reasoning. But the returns are already flattening, and the bill is growing faster than the benchmark curve.",
      },
      {
        speaker: "con",
        text: "Flattening benchmarks usually mean the test is too easy, not that the technology is done. We have been here before with chess, vision, and speech.",
      },
      {
        speaker: "pro",
        text: "Those fields had clear objective functions. Language models are being asked to reason, plan, and stay truthful, and scaling alone has not delivered any of that.",
      },
      {
        speaker: "con",
        text: "Scaling delivered enough to build products people use every day. Calling that a wall is like calling the first airplane a failure because it could not cross an ocean.",
      },
      {
        speaker: "pro",
        text: "The first airplane did not require a data center the size of a small country. The economics matter, and the next order of magnitude may not be fundable.",
      },
      {
        speaker: "con",
        text: "Costs fall with engineering. The real wall is imagination, not physics. The models are already useful; we are still learning how to deploy them.",
      },
      {
        speaker: "pro",
        text: "Useful is not the same as reliable. A system that is right eighty percent of the time is a tool, not an infrastructure layer you can trust with everything.",
      },
      {
        speaker: "con",
        text: "Then we should engineer reliability instead of waiting for a miracle. The wall is real, but it is a wall for lazy scaling, not for the field.",
      },
    ],
  },
  monoliths: {
    id: "monoliths",
    title: "Monoliths vs. Microservices",
    lines: [
      {
        speaker: "pro",
        text: "Most teams do not have a microservices problem. They have a deployment discipline problem, and a monolith gives them one place to fix it.",
      },
      {
        speaker: "con",
        text: "One place to fix it is also one place to break it. A monolith turns every small mistake into a shared outage and every team into a release committee.",
      },
      {
        speaker: "pro",
        text: "That is a fear, not a law. Modules, tests, and feature flags give you boundaries without the operational tax of a dozen distributed transactions.",
      },
      {
        speaker: "con",
        text: "Boundaries that live in the same process are suggestions. When the pressure hits, they erode, and then you have a distributed monolith with none of the benefits.",
      },
      {
        speaker: "pro",
        text: "Which is why you start with a monolith and earn your way out. Premature decomposition is just paying the network tax before you have a network problem.",
      },
      {
        speaker: "con",
        text: "You never get the chance to earn your way out if the monolith becomes the company’s only source of truth. Migration is where the real bill arrives.",
      },
      {
        speaker: "pro",
        text: "Every architecture accumulates a bill. The question is whether you pay it once, deliberately, or every day in latency, coordination, and deploy anxiety.",
      },
      {
        speaker: "con",
        text: "I will take the bill I can see. A monolith hides its coupling until the worst possible moment, and then it presents the invoice all at once.",
      },
    ],
  },
  school: {
    id: "school",
    title: "AI tutors vs. homework",
    lines: [
      {
        speaker: "pro",
        text: "Homework was designed for a world without tutors. A patient AI can meet each student at their level, at midnight, without waiting for a grading queue.",
      },
      {
        speaker: "con",
        text: "Patience is not pedagogy. An AI that confidently invents a wrong explanation is worse than no tutor at all, especially for the students least able to catch it.",
      },
      {
        speaker: "pro",
        text: "Wrong answers are a solvable engineering problem. Stale worksheets and one-size-fits-all assignments are a structural problem we have simply accepted.",
      },
      {
        speaker: "con",
        text: "We have not solved it, though. We have wrapped a chatbot around it. Teachers still need to verify the work, and now they have a new source of confident nonsense.",
      },
      {
        speaker: "pro",
        text: "Teachers already verify work. The difference is that an AI can surface where a student is stuck before the worksheet is returned a week later.",
      },
      {
        speaker: "con",
        text: "Surfacing a signal is useful. Replacing the homework is not. The struggle is where learning happens, and outsourcing it teaches students to trust the first fluent answer.",
      },
      {
        speaker: "pro",
        text: "That is a design choice, not an inevitability. A good AI tutor asks questions, withholds answers, and makes the student explain their reasoning.",
      },
      {
        speaker: "con",
        text: "Then call it a supplement, not a replacement. The moment we sell it as a replacement, we stop investing in the thing that actually works: skilled teachers.",
      },
    ],
  },
};

const GENERIC_SCRIPT: ReplayScript = {
  id: "generic",
  title: "The case for local AI",
  lines: [
    {
      speaker: "pro",
      text: "Running the model on your own machine is not a compromise. It is the difference between a demo you trust and a service you have to trust.",
    },
    {
      speaker: "con",
      text: "It is also the difference between a model that works and a model that fits. Local inference has a hard ceiling, and most users will hit it.",
    },
    {
      speaker: "pro",
      text: "A ceiling you can see is better than a promise you cannot audit. No API keys, no rate limits, no silent changes to the weights behind your product.",
    },
    {
      speaker: "con",
      text: "No rate limits, but also no fallback when the driver crashes. Distributed systems exist because local machines fail in the middle of the night.",
    },
    {
      speaker: "pro",
      text: "The browser is the fallback. If the local engine fails, the app degrades to a replay instead of a blank error page.",
    },
    {
      speaker: "con",
      text: "A replay is not a product. Degrading gracefully is good engineering, but it is not the same as delivering the feature the user actually asked for.",
    },
    {
      speaker: "pro",
      text: "The feature is privacy and control. For a debate toy, a replay is a perfectly honest boundary; nobody’s credit card is on the line.",
    },
    {
      speaker: "con",
      text: "And for anything serious, a local-only toy is exactly what it sounds like. The interesting question is what happens when the stakes stop being fun.",
    },
  ],
};

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const PRESET_MATCHES = PRESETS.map((preset) => ({
  id: preset.id,
  needles: [normalize(preset.topic), normalize(preset.label)],
}));

/**
 * Picks the demo script that best matches the current motion. Custom motions
 * receive a bundled generic debate, so the replay button never dead-ends.
 */
export function getReplayScript(topic: string): { script: ReplayScript; matched: boolean } {
  const normalized = normalize(topic);
  for (const match of PRESET_MATCHES) {
    if (match.needles.some((needle) => needle.length > 0 && normalized.includes(needle))) {
      return { script: SCRIPTS[match.id], matched: true };
    }
  }
  return { script: GENERIC_SCRIPT, matched: false };
}

export const REPLAY_SCRIPTS: readonly ReplayScript[] = [...Object.values(SCRIPTS), GENERIC_SCRIPT];
