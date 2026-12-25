/** A breadcrumb request lost a race with a newer click or a closed dropdown. */
export class BreadcrumbInteractionSupersededError extends Error {
  constructor() {
    super('Breadcrumb interaction superseded')
    this.name = 'BreadcrumbInteractionSupersededError'
  }
}

export type BreadcrumbInteraction = {
  isCurrent: () => boolean
  assertCurrent: () => void
}

/**
 * One queue per open picker: every new click starts a generation and invalidates earlier requests,
 * so a slow stat/open cannot land after the user has moved on.
 */
export class BreadcrumbInteractionQueue {
  private generation = 0

  begin(): BreadcrumbInteraction {
    const generation = ++this.generation
    const isCurrent = (): boolean => generation === this.generation
    return {
      isCurrent,
      assertCurrent: () => {
        if (!isCurrent()) {
          throw new BreadcrumbInteractionSupersededError()
        }
      }
    }
  }

  invalidate(): void {
    this.generation++
  }
}
