// An opt-in diagnostic for the crowd run. IDs are the sim's guest IDs, not sprite or wear IDs.
export class GuestTrace {
  constructor() {
    this.runs = new Map();
    this.longest = { frames: 0, guest: null, reason: null };
    this.last = { placed: 0, fine: 0, worn: 0, scratch: 0, placeholder: 0, nothing: 0, hidden: 0 };
    this.totals = { frames: 0, placed: 0, fine: 0, worn: 0, scratch: 0, placeholder: 0, nothing: 0, hidden: 0 };
    this.minPlaced = null;
    this.emptyRun = 0;
    this.longestEmpty = 0;
    this.allMissingRun = 0;
    this.longestAllMissing = 0;
    this.poseRuns = new Map();
    this.longestWithoutPose = { frames: 0, guest: null, reason: null };
  }

  frame(samples) {
    const counts = { placed: 0, fine: 0, worn: 0, scratch: 0, placeholder: 0, nothing: 0, hidden: 0 };
    const next = new Map();
    const nextPose = new Map();
    for (const [id, kind, why = "no picture", poseMissing = false] of samples) {
      counts.placed++;
      counts[kind]++;
      if (poseMissing || kind === "nothing" || kind === "placeholder") {
        const run = { frames: (this.poseRuns.get(id)?.frames ?? 0) + 1, guest: id, reason: why };
        nextPose.set(id, run);
        if (run.frames > this.longestWithoutPose.frames) this.longestWithoutPose = run;
      }
      if (kind !== "nothing") continue;
      const prior = this.runs.get(id);
      const run = { frames: (prior?.frames ?? 0) + 1, guest: id, reason: why };
      next.set(id, run);
      if (run.frames > this.longest.frames) this.longest = run;
    }
    this.runs = next;
    this.poseRuns = nextPose;
    this.last = counts;
    this.minPlaced = this.minPlaced === null ? counts.placed : Math.min(this.minPlaced, counts.placed);
    this.emptyRun = counts.placed === 0 ? this.emptyRun + 1 : 0;
    this.longestEmpty = Math.max(this.longestEmpty, this.emptyRun);
    const visible = counts.placed - counts.hidden;
    this.allMissingRun = visible > 0 && counts.nothing === visible ? this.allMissingRun + 1 : 0;
    this.longestAllMissing = Math.max(this.longestAllMissing, this.allMissingRun);
    this.totals.frames++;
    for (const key of Object.keys(counts)) this.totals[key] += counts[key];
  }
}
