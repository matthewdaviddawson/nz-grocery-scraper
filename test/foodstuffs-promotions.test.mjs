import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPromotions } from '../src/scrapers/foodstuffs.js';

// Foodstuffs sends prices in cents; readPromotions returns dollars like the rest of the scraper.
const promo = (rewardValue, { threshold = 1, card = false, best = false } = {}) => ({ rewardType: 'NEW_PRICE', rewardValue, threshold, cardDependencyFlag: card, bestPromotion: best });

test('no promotions keeps the shelf price', () => {
  assert.deepEqual(readPromotions([], 5.99), { price: 5.99, unit: null, memberPrice: null, multibuyQty: null, multibuyTotal: null, label: null });
});

test('a public special becomes the shelf price', () => {
  const r = readPromotions([promo(399)], 5.99);
  assert.equal(r.price, 3.99);
  assert.equal(r.label, 'Special');
  assert.equal(r.memberPrice, null);
});

test('a Clubcard-only price stays a member price', () => {
  const r = readPromotions([promo(399, { card: true, best: true })], 5.99);
  assert.equal(r.price, 5.99);
  assert.equal(r.memberPrice, 3.99);
  assert.equal(r.label, 'Clubcard price');
});

test('a public special is kept even when Foodstuffs marks the Clubcard price as best', () => {
  const r = readPromotions([promo(349, { card: true, best: true }), promo(449)], 5.99);
  assert.equal(r.price, 4.49);
  assert.equal(r.memberPrice, 3.49);
  assert.equal(r.label, 'Special');
});

test('a Clubcard price no better than the public special is not recorded', () => {
  const r = readPromotions([promo(449, { card: true }), promo(449)], 5.99);
  assert.equal(r.memberPrice, null);
});

test('promotions that are not cheaper than the shelf price are ignored', () => {
  const r = readPromotions([promo(599), promo(650, { card: true })], 5.99);
  assert.equal(r.price, 5.99);
  assert.equal(r.memberPrice, null);
  assert.equal(r.label, null);
});

test('multibuys: public preferred, and "(Clubcard)" only when the multibuy needs the card', () => {
  const pub = readPromotions([promo(600, { threshold: 2, card: true }), promo(700, { threshold: 2 }), promo(299, { card: true })], 3.99);
  assert.equal(pub.multibuyQty, 2);
  assert.equal(pub.multibuyTotal, 7);
  assert.equal(pub.label, '2 for $7.00');
  assert.equal(pub.memberPrice, 2.99);

  const card = readPromotions([promo(600, { threshold: 2, card: true })], 3.99);
  assert.equal(card.label, '2 for $6.00 (Clubcard)');
});

test('other reward types are ignored', () => {
  const r = readPromotions([{ rewardType: 'PERCENT_OFF', rewardValue: 20 }], 5.99);
  assert.equal(r.price, 5.99);
  assert.equal(r.label, null);
});
