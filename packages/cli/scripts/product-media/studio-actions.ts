import type { Locator, Page } from 'playwright'

export async function openSpecification(
  page: Page,
  name: string,
): Promise<void> {
  await page
    .getByRole('button', { name: 'Specifications', exact: true })
    .click()
  const back = page.getByRole('button', { name: 'Back to Specifications' })
  if (await back.isVisible()) await back.click()
  await setPanel(page, 'Left sidebar', true)
  await page
    .getByRole('tablist', { name: 'Specifications workbench rail' })
    .getByRole('tab', { name: 'Specifications', exact: true })
    .click()
  const title = page.getByRole('heading', {
    name: name.replace(/ \d+$/, ''),
    level: 2,
    exact: true,
  })
  const toggle = page.getByRole('button', { name, exact: true })
  // Selecting a collapsed group opens it; an open group needs a second click.
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (await title.isVisible()) return
    await toggle.click()
    await page.waitForTimeout(300)
  }
  await title.waitFor()
}

export async function setPanel(
  page: Page,
  panel: string,
  visible: boolean,
): Promise<void> {
  const toggle = page.getByRole('button', {
    name: `${visible ? 'Show' : 'Hide'} ${panel}`,
  })
  if (await toggle.isVisible()) await toggle.click()
}

/** Waits for the run Studio just started to end and its controls to return. */
export async function waitForRunToFinish(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: 'Cancel run' })
    .waitFor({ timeout: 5_000 })
    .catch(() => null)
  await page
    .getByRole('button', { name: 'Cancel run' })
    .waitFor({ state: 'detached', timeout: 90_000 })
  await page
    .getByRole('button', { name: 'More run options' })
    .waitFor({ timeout: 10_000 })
}

/** The first-run guide is for new users; it is not part of these views. */
export async function dismissFirstRunGuide(page: Page): Promise<void> {
  await page
    .getByRole('button', { name: 'Specifications', exact: true })
    .waitFor()
  const dismiss = page.getByRole('button', { name: 'Dismiss first-run guide' })
  if (await dismiss.isVisible()) await dismiss.click()
}

/** Scrolls the nearest scrolling container so `target` sits `offset` px below its top. */
export async function scrollToTop(
  target: Locator,
  offset: number,
): Promise<void> {
  await target.evaluate((element, gap) => {
    element.scrollIntoView({ block: 'start' })
    let container = element.parentElement
    while (container && container.scrollHeight <= container.clientHeight) {
      container = container.parentElement
    }
    container?.scrollBy(0, -gap)
  }, offset)
}

/** Drags the workbench divider so the bottom panel's top edge sits at `top`. */
export async function resizeBottomPanel(
  page: Page,
  top: number,
): Promise<void> {
  const divider = page.getByRole('separator').last()
  const box = await divider.boundingBox()
  if (!box) throw new Error('The bottom panel divider is not visible')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, top, { steps: 8 })
  await page.mouse.up()
}
