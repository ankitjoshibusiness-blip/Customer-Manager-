import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APP_LANGUAGES,
  normalizeLanguage,
  translate,
  TRANSLATIONS,
  type TranslationKey,
} from './i18n';

test('normalizeLanguage maps supported language codes and defaults unknown codes to en', () => {
  assert.equal(normalizeLanguage('en'), 'en');
  assert.equal(normalizeLanguage('gu'), 'gu');
  assert.equal(normalizeLanguage('HI'), 'hi');
  assert.equal(normalizeLanguage(' mr '), 'mr');
  assert.equal(normalizeLanguage('fr'), 'en');
  assert.equal(normalizeLanguage(''), 'en');
  assert.equal(normalizeLanguage(null), 'en');
});

test('all supported languages define non-empty translations for every key', () => {
  const keys = Object.keys(TRANSLATIONS.en) as TranslationKey[];
  assert.ok(keys.length > 50);
  for (const lang of APP_LANGUAGES) {
    for (const key of keys) {
      const value = translate(lang.code, key);
      assert.equal(typeof value, 'string');
      assert.ok(value.trim().length > 0, `Missing translation for ${lang.code}.${key}`);
    }
  }
});

test('translate returns localized app and EMI Calculator strings for Gujarati, Hindi, and Marathi', () => {
  assert.equal(translate('en', 'nav.customers'), 'Customers');
  assert.equal(translate('gu', 'nav.customers'), 'ગ્રાહકો');
  assert.equal(translate('hi', 'nav.customers'), 'ग्राहक');
  assert.equal(translate('mr', 'nav.customers'), 'ग्राहक');

  assert.equal(translate('en', 'emi.monthlyEmi'), 'YOUR MONTHLY EMI');
  assert.equal(translate('gu', 'emi.monthlyEmi'), 'તમારી માસિક EMI');
  assert.equal(translate('hi', 'emi.monthlyEmi'), 'आपकी मासिक EMI');
  assert.equal(translate('mr', 'emi.monthlyEmi'), 'तुमचा मासिक EMI');
});
