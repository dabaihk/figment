/** What a finished turn asks of the person in plain words: its last paragraph, if there is a question in it. */
export function questionIn(text: string) {
  const last = text.replace(/```[\s\S]*?(```|$)/g, '').trim().split(/\n\s*\n/).at(-1)?.trim() ?? ''
  const plain = last.replace(/`[^`]*`/g, 'x').replace(/https?:\/\/\S+/g, 'x')
  const asks = plain.match(/[^.!?。！？\n]*[?？](?=["”'’)*_\s]|$|[^\x00-\x7f])/g)?.filter(q => !/anything else|what else|something else/i.test(q))
  return asks?.length ? last.slice(0, 2000) : ''
}
