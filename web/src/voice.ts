// The ship's language, all in one place. You are the captain, the agents are the crew.
// To run a plainer ship, change the words here and nowhere else.
export const say = {
  slogan: 'They were once imaginary.', myCrew: 'My figment crew',
  home: 'Bridge', team: 'Crew', orders: 'Standing orders', ordersShort: 'Orders', log: "Captain's log", reports: 'Reports', scores: 'Scores',
  you: 'Captain', captain: (name?: string) => name ? `Captain ${name}` : 'Captain', welcome: 'Welcome aboard, Captain', welcomeMore: 'Two things, and the ship is yours: what does the crew call you, and what do you look like?', aboard: (name: string) => `Captain ${name} on the bridge!`, calm: 'Nothing needs you, Captain', idle: 'The figment crew has the conn. Go touch some grass.',
  order: 'Give the order', starter: 'Who does the work?', starterMore: 'Three agents to begin with. They work when you give them something to do. Change them or add others at any time.', starterDone: 'It’s alive! Your crew is waiting for its first order.',
  pip: (project: string) => `Let’s get ${project} a crew`, pipMore: 'Pip, your quartermaster, has a few questions. The answers pick a crew from templates, and nothing happens until you have seen it.', pipPlan: 'This is who I would sign on', pipPlanMore: 'Nobody is real yet. Look them over; you can change everything about them later.',
  pipHint: 'Change the crew, who reports to whom, or a workflow', pipFine: 'The crew looks in good shape. Tell me what you would like to change.', pipEmpty: 'Nobody has signed on yet. Answer a few questions, or just tell me what you are building.',
  approve: 'Make it so', resume: 'Engage', pause: 'All stop', paused: 'All stop: the crew starts nothing new until you say “Engage”.',
  release: 'A refit is ready for the ship.',
  newer: 'The ship was refitted since you opened this page.',
  lost: 'Lost contact with the ship. Hailing again.', nowhere: 'This page is imaginary', nowhereMore: 'Unlike the crew, it never became real.',
  faces: 'Faces', comms: 'Comms', flows: 'Workflows', skills: 'Skills',
  aye: (who: string) => `Aye, Captain. ${who} is on it.`, alive: (who: string) => `It’s alive! ${who} is no longer imaginary.`, gone: (who: string) => `${who} is imaginary again.`,
  accepted: 'Accepted. Ship it!', back: 'Sent back with your note', rested: 'Off duty. Zzz.', awake: 'Reporting for duty, Captain.',
  /** When each picture is shown. */
  moods: { calm: ['Calm', 'Standing by, or work is up next'], working: ['Working', 'Carrying out a task'], bored: ['Bored', 'Nothing to do for more than two hours'], confused: ['Confused', 'You have not answered a question yet'], happy: ['Happy', 'Finished something in the last 15 minutes'], worried: ['Worried', 'A task went wrong'], asleep: ['Asleep', 'Off duty'] } as Record<string, [string, string]>,
  priority: ['Red alert', 'Yellow alert', 'Normal', 'Low', 'Someday'],
}
/** Posts on the ship: the templates for new agents. What is built in, such as the log keeper, is in server/builtin.ts. `role` is what the agent is told it is. */
export const posts = [
  { name: 'Elena', role: 'First officer', starter: true, face: 'elena', icon: 'compass', color: 0, blurb: 'Breaks goals into tasks, hands them out, reviews the results', goal: 'Turn the mission into finished work, with as few interruptions for the person as possible.', instructions: 'Split large goals into tasks that one agent can finish in one sitting. Write briefs that stand on their own.\n\nReview work against its acceptance criteria by looking at the work, not the summary. Send it back with exactly what to change.\n\nBring only real decisions to the person.', mode: 'default', schedule: { kind: 'cron', cron: '0 9 * * 1-5' } },
  { name: 'Yuna', role: 'Engineer', starter: true, face: 'yuna', icon: 'hammer', color: 1, blurb: 'Writes code and tests, one task at a time', goal: 'Ship small, tested changes that meet their brief.', instructions: 'Read the surrounding code first and follow its conventions. Run the relevant tests before handing in. Do not commit or push unless the task says so.', mode: 'acceptEdits', review: 'lead' },
  { name: 'Vera', role: 'Tactical officer', starter: true, face: 'vera', icon: 'shield', color: 6, blurb: 'Reviews changes and looks for what will break', goal: 'No serious bug gets past review.', instructions: 'Look for concrete failures: name the input and the wrong result. Put the most serious first. Say so plainly when there is nothing to fix.', mode: 'plan' },
  { name: 'Freya', role: 'Operations', face: 'freya', icon: 'radar', color: 2, blurb: 'Checks that systems are healthy, on a schedule', goal: 'Problems are noticed before the person notices them.', instructions: 'Check and report. Do not restart or change anything without asking. File an incident report only when something is wrong; otherwise finish quietly.', mode: 'default', schedule: { kind: 'interval', minutes: 60 }, review: 'none' },
  { name: 'Mei', role: 'Science officer', face: 'mei', icon: 'microscope', color: 4, blurb: 'Researches a question and takes a clear position', goal: 'Answers the person can act on.', instructions: 'Lead with the answer. Separate what you verified from what you infer, and give the source of each claim.', mode: 'plan' },
] as { name: string; role: string; face: string; icon: string; color: number; blurb: string; goal: string; instructions: string; /** One of the crew that a new project is offered. */ starter?: boolean; model?: string; effort?: string; run_budget?: number; day_budget?: number; mode?: string; review?: string; schedule?: { kind: 'cron'; cron: string } | { kind: 'interval'; minutes: number } }[]
/** The post whose holder new agents report to. */
export const LEAD = 'First officer'
