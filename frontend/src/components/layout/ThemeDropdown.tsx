import { useMemo } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import '../../i18n'
import type { ThemeMode } from '../../utils/theme'
import { HeaderPillDropdown } from './HeaderPillDropdown'
import type { PillOption } from './HeaderPillDropdown'

type Props = {
  themeMode: ThemeMode
  onChange: (mode: ThemeMode) => void
}

export default function ThemeDropdown({ themeMode, onChange }: Props) {
  const { t } = useTranslation()

  const options = useMemo<PillOption<ThemeMode>[]>(
    () => [
      {
        value: 'light',
        shortLabel: t('nav.themeLight'),
        menuLabel: t('nav.themeLight'),
        icon: <Sun className="h-3.5 w-3.5" />,
      },
      {
        value: 'dark',
        shortLabel: t('nav.themeDark'),
        menuLabel: t('nav.themeDark'),
        icon: <Moon className="h-3.5 w-3.5" />,
      },
      {
        value: 'auto',
        shortLabel: t('nav.themeAuto'),
        menuLabel: `${t('nav.themeAuto')} (System)`,
        icon: <Monitor className="h-3.5 w-3.5" />,
      },
    ],
    [t],
  )

  return (
    <HeaderPillDropdown
      ariaLabel={t('nav.appearance', 'Appearance')}
      value={themeMode}
      options={options}
      onChange={onChange}
      align="right"
      menuMinWidth={155}
    />
  )
}
