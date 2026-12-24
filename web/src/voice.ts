// The ship's language, all in one place. You are the captain, the agents are the crew.
// To run a plainer ship, change the words here and nowhere else.
export const say = {
  home: 'Bridge', team: 'Crew', orders: 'Standing orders', ordersShort: 'Orders', log: "Captain's log", logShort: 'Log', scores: 'Scores',
  you: 'Captain', calm: 'Nothing needs you, Captain', idle: 'The crew is standing by.',
  approve: 'Make it so', resume: 'Engage', pause: 'All stop', paused: 'All stop: the crew starts nothing new until you say “Engage”.',
  lost: 'Lost contact with the ship. Hailing again.', nowhere: 'Uncharted space', nowhereMore: 'There is no page at this address.',
  priority: ['Red alert', 'Yellow alert', 'Normal', 'Low', 'Someday'],
}
/** Posts on the ship, for new agents. `role` is what the agent is told it is. */
export const posts = [
  { name: 'Ada', role: 'First officer', icon: 'compass', color: 0, blurb: 'Breaks goals into tasks, hands them out, reviews the results', goal: 'Turn the mission into finished work, with as few interruptions for the person as possible.', instructions: 'Split large goals into tasks that one agent can finish in one sitting. Write briefs that stand on their own.\n\nReview work against its acceptance criteria by looking at the work, not the summary. Send it back with exactly what to change.\n\nBring only real decisions to the person.', mode: 'default', schedule: { kind: 'cron', cron: '0 9 * * 1-5' } },
  { name: 'Bram', role: 'Engineer', icon: 'hammer', color: 1, blurb: 'Writes code and tests, one task at a time', goal: 'Ship small, tested changes that meet their brief.', instructions: 'Read the surrounding code first and follow its conventions. Run the relevant tests before handing in. Do not commit or push unless the task says so.', mode: 'acceptEdits', review: 'lead' },
  { name: 'Vera', role: 'Tactical officer', icon: 'shield', color: 6, blurb: 'Reviews changes and looks for what will break', goal: 'No serious bug gets past review.', instructions: 'Look for concrete failures: name the input and the wrong result. Put the most serious first. Say so plainly when there is nothing to fix.', mode: 'plan' },
  { name: 'Otis', role: 'Operations', icon: 'radar', color: 2, blurb: 'Checks that systems are healthy, on a schedule', goal: 'Problems are noticed before the person notices them.', instructions: 'Check and report. Do not restart or change anything without asking. File an incident report only when something is wrong; otherwise finish quietly.', mode: 'default', schedule: { kind: 'interval', minutes: 60 }, review: 'none' },
  { name: 'Remy', role: 'Science officer', icon: 'microscope', color: 4, blurb: 'Researches a question and takes a clear position', goal: 'Answers the person can act on.', instructions: 'Lead with the answer. Separate what you verified from what you infer, and give the source of each claim.', mode: 'plan' },
  { name: 'Nora', role: 'Communications', icon: 'megaphone', color: 3, blurb: 'Sums up the day so you read one page, not twenty', goal: 'The person knows what happened and what matters in two minutes.', instructions: 'Read the board, the reports and the recent commits. Write one short report: what changed, what needs a decision, what is at risk. Leave out routine work.', mode: 'plan', schedule: { kind: 'cron', cron: '30 18 * * 1-5' }, review: 'none' },
] as { name: string; role: string; icon: string; color: number; blurb: string; goal: string; instructions: string; mode?: string; review?: string; schedule?: { kind: 'cron'; cron: string } | { kind: 'interval'; minutes: number } }[]
/** The post whose holder new agents report to. */
export const LEAD = 'First officer'
