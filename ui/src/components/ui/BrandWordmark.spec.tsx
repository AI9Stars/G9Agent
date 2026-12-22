// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, expect, it } from 'vitest';
import { createTestI18n } from '../../i18n/testInstance';
import BrandWordmark from './BrandWordmark';

afterEach(cleanup);

it('retains the Chinese lettering and accessible name across language switches', async () => {
  const i18n = await createTestI18n('en');
  render(<I18nextProvider i18n={i18n}><BrandWordmark /></I18nextProvider>);
  expect(screen.getByRole('img', { name: '九格智能体' }).textContent).toBe('九格智能体');
  const outline = document.querySelector('svg path');
  expect(outline?.getAttribute('d')).toBeTruthy();
  await act(() => i18n.changeLanguage('zh-CN'));
  expect(screen.getByRole('img', { name: '九格智能体' }).textContent).toBe('九格智能体');
  expect(document.querySelector('svg path')).toBe(outline);
  await act(() => i18n.changeLanguage('en'));
  expect(screen.getByRole('img', { name: '九格智能体' })).toBeTruthy();
});
