// Which program drives a session. There is one so far.
import { claude } from './claude.ts'
import type { Driver } from './driver.ts'

export const driver: Driver = claude
