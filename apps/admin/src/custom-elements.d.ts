import type { HTMLAttributes } from 'vue'

declare module 'vue' {
  export interface GlobalComponents {
    'relative-time': new () => {
      $props: HTMLAttributes & {
        datetime?: string
        lang?: string
        prefix?: string
        'time-zone'?: string
        timeZone?: string
        'hour-cycle'?: string
        hourCycle?: string
        threshold?: string
        'no-title'?: boolean | ''
        noTitle?: boolean | ''
      }
    }
  }
}
