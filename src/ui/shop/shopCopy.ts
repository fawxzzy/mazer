/** Coin shop copy (coinshop-20270101). Plain, short, in the game's voice. No copy here reaches players while the flag is off. */
export const SHOP_COPY = Object.freeze({
  backToMenu: 'Back to menu',
  buy: (price: number) => `Buy for ${price}`,
  buyConfirm: (price: number) => `Tap again to spend ${price}`,
  categoriesLabel: 'Shop categories',
  close: 'Close',
  coinsLabel: (n: number) => `${n} coins`,
  equipped: 'Wearing',
  equip: 'Wear it',
  notOpen: 'The shop could not open right now. Your coins are safe. Try again in a moment.',
  signIn: 'Sign in to use the shop. Your coins and looks follow your account.',
  owned: 'Owned',
  pickOne: 'Tap a look to try it on.',
  previewBanner: 'Preview coins. Nothing you buy here is saved.',
  priceChanged: 'That price just changed. Check it and try again.',
  short: (missing: number) => `You need ${missing} more coins. Clear levels and play the Daily to earn them.`,
  bought: (name: string) => `${name} is yours. Tap Wear it to put it on.`,
  wearing: (name: string) => `Now wearing ${name}.`,
  failed: 'That did not go through. Nothing was spent.',
  soonHeading: 'Coming soon',
  soonTag: 'Soon',
  title: 'Shop'
});
