// The tools a session gets from Figment. They are described here in plain terms; each driver hands them to its program in its own way.
import type { z } from 'zod'

export type Reply = { content: { type: 'text'; text: string }[]; isError?: boolean }
export type Tool<S extends z.ZodRawShape = any> = {
  name: string; description: string; shape: S
  /** `extra.signal` is aborted when the call is. */
  handler: (args: z.infer<z.ZodObject<S>>, extra: any) => Promise<Reply>
}
export const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, handler: Tool<S>['handler']): Tool<S> => ({ name, description, shape, handler })
