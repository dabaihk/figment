# Five decisions, one queue

[Figment](../README.md) · [Try the interactive demo](https://dabaihk.github.io/figment/) · [中文导览](bridge-tour.zh-CN.md) · [Run locally](../README.md#try-it)

The overnight import failed. A coding session wants to write a file. Another asks whether a button should be blue or green. Which one would you open first?

The Bridge in Figment puts Claude Code and Codex CLI requests in one place and shows what each decision holds up. Here’s a project with five decisions and two finished tasks to read. The screenshots use Figment’s [sample crew](../test/seed.ts) and [scripted replies](../test/mock-api.ts). You can explore them without a model account.

![Vera’s failed import holds up another task. A review, a file write, a question and a plan are also waiting.](images/decision.png)

## Start with the import

Vera’s import has a red alert and one task depends on it. Once the feed is back, you can leave a note right on the card.

> Retry once. Stop if the batch ID is already in the database.

**Run again** puts the task back in the queue with that instruction. The dependent task still has to wait for the import to finish. If the feed is down for another hour, choose **Snooze** instead. The card goes away for a while and the work stays blocked.

## Would you accept the performance report?

Mei checked the site. The home page took 0.31 seconds, the library took 0.84 seconds and both returned HTTP 200. Her assignment was to find **why** the library was slow.

<details>
<summary>Open Mei’s review and see what to ask next</summary>

![Mei’s review shows both page timings and a draft question about the database query.](images/review.png)

The timings tell you where to look. To find the cause, write “How much of that 0.84 seconds was the database query?” and choose **Send back**. When the task returns, its latest report appears separately from **Earlier runs**. You can tell which attempt produced each measurement.

</details>

## Answer the other three

| Waiting on the Bridge | What you can do |
| --- | --- |
| A file write | Inspect the proposed change. **Allow once** covers that request. **Refuse** lets you suggest another approach. |
| A button colour | Pick an option or type your own answer. It goes back to the session that asked. |
| A migration plan | Ask for changes, approve the plan or hand it to another agent. |

Use **J** and **K** to move between cards and **O** to open the selected item. Finished work sits under **To read**. If you assign reviews to a lead agent, the lead can return a draft for another pass before it reaches you.

## How long did the crew wait?

![The sample digest shows 10 of 12 runs handled without the captain and 35 seconds of total waiting.](images/waits.png)

In this test, 10 of 12 runs went through without the captain. The five decisions above include questions from personal sessions, so their count can differ from the number of crew runs that needed help.

Figment [adds up the time each decision waited](api.md#how-long-did-work-wait-for-a-decision). If two requests wait through the same five-minute meeting, the total is ten minutes. That makes it useful for spotting delays across parallel work. The figures here come from the test, including the sample cost.

## Try one decision in your own project

[Start Figment](../README.md#try-it), configure Claude Code or [Codex CLI](codex.md) and open a session in a scratch folder. A real session uses your plan or API credit. Try this prompt.

> Plan a README for this empty project. Use the question tool to ask me whether the reader is a first-time user or a contributor. Wait for my answer before drafting. Leave the files unchanged.

Go back to the Bridge. If the agent uses the question tool, answer on the card, then open the session to see how the draft changes. [Tell us which decision you still had to open a terminal for.](https://github.com/dabaihk/figment/issues)
