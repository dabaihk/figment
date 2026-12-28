// The five choices stay in this tab. Only the language link carries progress across pages.
const zh = document.documentElement.lang === 'zh-CN'
const t = (en, cn) => zh ? cn : en
const el = id => document.getElementById(id)
const faces = [el('vera').innerHTML, el('mei').innerHTML, '±', '?', '↗']

// Short label, title, queue detail, heading, prompt, evidence and two possible outcomes.
function stories(){return [
 [t("Import","导入"),t("Import last night’s feed","导入昨晚的数据"),t("Vera · Holds up 1 task","Vera · 另有 1 项任务在等"),t("Vera · Blocked","Vera · 遇到阻碍"),
 t("The feed went down halfway through the import. It’s back now, but a second task still needs the data. What should Vera do?","数据导入到一半时中断了。现在数据源已恢复，另一项任务还在等这批数据。要让 Vera 怎么做？"),
 t("Note for the next run","给下一次运行的留言"),t("Retry once. Stop if the batch ID is already in the database.","重试一次。先查批次号，如果数据库里已有这个批次，就停下来。"),
 [t("Run again","重新运行"),t("Vera gets your instruction with the retry. The dependent task still waits for the import to finish.","Vera 重试时会收到你的指示。依赖这批数据的任务仍需等待导入结束。")],
 [t("Snooze for 1h","稍后提醒"),t("The card is tucked away for an hour. Both tasks are still waiting. You can bring the card back early in Figment.","卡片暂时收起一小时，两项任务仍在等待。在 Figment 中可以提前恢复卡片。")]],
 [t("Review","审核"),t("Find why the library is slow","查出资料库页面慢的原因"),t("Mei · 1 report","Mei · 1 份报告"),t("Mei · Review","Mei · 等待审核"),
 t("Mei checked the site. Both pages returned HTTP 200. Has she explained the delay?","Mei 检查了网站。两个页面都返回 HTTP 200。她解释了慢在哪里吗？"),
 t("Report from this run","本次运行的报告"),t("Home   0.31 s   ·   Library   0.84 s   ·   0 errors","首页 0.31 秒 · 资料库 0.84 秒 · 0 个错误"),
 [t("Send back with a question","退回并追问"),t("Mei gets your question with the task. “How much of that 0.84 seconds was the database query?” The current report stays with this run.","Mei 会收到你的追问：“这 0.84 秒里，数据库查询占了多少？”这份报告仍保留在本次运行记录中。")],
 [t("Accept","接受"),t("The task is marked done. The report shows which page took longer. The cause is still open.","任务已标记为完成。报告说明了哪个页面耗时长，原因仍然未知。")]],
 [t("File","文件"),t("Redesign the header","修改页头"),t("Claude Code · File write","Claude Code · 写文件"),t("Claude Code · Permission","Claude Code · 请求授权"),
 t("The session proposes two lines for the new header. Look at the file name before you decide.","助手想为新页头写两行代码。决定之前，先看看文件名。"),
 "hello.txt",'<code>+ export const title = "Research"<br>+ export const height = 56</code>',
 [t("Refuse","拒绝"),t("The write is refused. In Figment you can add a note, for example “Find the existing header component first.”","这次写入被拒绝。还可以补一句“先找到现有的页头组件”。")],
 [t("Allow once","仅允许一次"),t("This permission covers the proposed write to hello.txt. A future request may need another decision.","本次仅授权写入 hello.txt。后续请求可能还需要确认。")]],
 [t("Colour","颜色"),t("Pick a button colour","选择按钮颜色"),t("Codex CLI · Question","Codex CLI · 提问"),t("Codex CLI · Question","Codex CLI · 提问"),
 t("Another session needs a colour for the Continue button. Choose here and the answer goes back to that session.","另一个会话正在等你决定“继续”按钮的颜色，在卡片上选择就能回复原会话。"),
 t("Two options","两个选项"),t("Blue matches the links. Green suggests “go”.","蓝色与链接一致，绿色表示可以继续。"),
 [t("Blue","蓝色"),t("That session can carry on with blue. The other sessions keep their own instructions.","这个会话会按蓝色方案继续，其他会话的指示保持不变。")],
 [t("Green","绿色"),t("That session can carry on with green. The other sessions keep their own instructions.","这个会话会按绿色方案继续，其他会话的指示保持不变。")]],
 [t("Plan","方案"),t("Plan the migration","拟定迁移方案"),t("Session · Plan ready","会话 · 方案待批"),t("Plan · Handoff","方案 · 交接"),
 t("The plan is ready. Would you give it to an engineer or ask the author for a way to roll back the change?","方案已经写好。是交给工程师执行，还是让原作者先补充回滚步骤？"),
 t("Proposed steps","拟定步骤"),t("Read the code → Change the header → Run the tests","阅读代码 → 修改页头 → 运行测试"),
 [t("Hand to Yuna","交给 Yuna"),t("Yuna receives the plan as a new task. You can choose Claude Code or Codex CLI for each agent in Figment.","Yuna 收到包含方案的新任务。可以为每个助手分别选用 Claude Code 或 Codex CLI。")],
 [t("Ask for changes","要求修改"),t("The author gets the request to add a rollback step. The plan still needs approval.","原会话收到补充回滚步骤的要求。方案仍需审批。")]]
]}
const guide = stories()
const cards = el('cards')
const panel = el('panel')
const otherLanguage = el('language')
const base = otherLanguage.href
// Five choices and the open card can travel in a fragment. Only accept a valid demo state.
const previous = /^#demo-([0-4])-([012]{5})$/.exec(location.hash)
let current = previous ? Number(previous[1]) : 0
const picks = [...(previous?.[2] ?? '00000')].map(Number)

function render(focus = false) {
  const count = picks.filter(Boolean).length
  el('progress').textContent = t(count+' / 5 answered','已处理 '+count+' / 5')
  otherLanguage.href = base + (count || current ? '#demo-'+current+'-'+picks.join('') : '')
  // All markup comes from the fixed samples above.
  cards.innerHTML = guide.map(([short,title,detail],i) => {
    const choice = picks[i] && guide[i][6+picks[i]][0]
    return '<button data-index="'+i+'" data-short="'+short+'" aria-label="'+title+(choice?' · '+choice:'')+'" class="row '+(choice?'done':'')+'" aria-pressed="'+(i===current)+'">'+
      '<span class="symbol">'+(choice?'✓':faces[i])+'</span><span><strong>'+title+'</strong><small>'+(choice||detail)+'</small></span></button>'
  }).join('')
  const [,,,heading,prompt,label,evidence,a,b] = guide[current]
  const title = '<div class="hint">'+heading+'</div><h2>'+guide[current][1]+'</h2>'
  if (picks[current]) {
    const done = count === guide.length
    const next = done
      ? '<a class="action" href="#install">'+t('Run Figment locally','本地运行')+'</a>'
      : '<button class="action" id="next">'+t('Next decision →','下一项 →')+'</button>'
    panel.innerHTML = title+'<div class="result">'+guide[current][6+picks[current]][1]+'</div><p>'+
      (done?t('You’ve handled all five decisions. Select any card to revisit it.','五项选择均已完成。可以选中任意卡片回顾或修改决定。'):t('You can revisit any decision in this demo.','演示中可以随时回顾其他卡片。'))+
      '</p><div class="actions">'+next+'<button class="outline" id="undo">'+t('Try another choice','重新选择')+'</button></div>'
  } else {
    panel.innerHTML = title+'<p>'+prompt+'</p><div class="evidence"><b>'+label+'</b>'+evidence+'</div>'+
      '<div class="actions"><button class="action" data-pick="1">'+a[0]+'</button><button class="outline" data-pick="2">'+b[0]+'</button></div>'
  }
  if (focus) panel.focus({preventScroll:true})
}
cards.onclick = e => {
  const button = e.target.closest('button')
  if (button) { current = Number(button.dataset.index); render(true) }
}
panel.onclick = e => {
  const button = e.target.closest('button')
  if (!button) return
  if (button.id === 'next') current = picks.indexOf(0)
  else picks[current] = button.id === 'undo' ? 0 : Number(button.dataset.pick)
  render(true)
}
el('restart').onclick = () => {
  current = 0
  picks.fill(0)
  render(true)
}
render()
el('demo').hidden = false
if (previous) el('demo').scrollIntoView()
