import { SegmentedControl, SegmentedControlItem } from '@/components/base/segmented-control/segmented-control';
import { t } from './i18n';
import type { Theme } from './ui';

export function ThemeSwitch({ theme, setTheme }: { theme: Theme; setTheme: (v: Theme) => void }) {
  return (
    <SegmentedControl aria-labelledby="theme-l" selectedKeys={[theme]} onSelectionChange={(k) => { const v = [...k][0]; if (v) setTheme(String(v) as Theme); }} className="w-full">
      <SegmentedControlItem id="auto" className="flex-1">{t('System')}</SegmentedControlItem>
      <SegmentedControlItem id="light" className="flex-1">{t('Light')}</SegmentedControlItem>
      <SegmentedControlItem id="dark" className="flex-1">{t('Dark')}</SegmentedControlItem>
    </SegmentedControl>
  );
}
