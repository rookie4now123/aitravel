import type { ReactNode } from 'react'
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Snowflake,
  Sun,
} from 'lucide-react'

export type WeatherVisual = {
  icon: ReactNode
  miniIcon: ReactNode
  cardClass: string
  badgeClass: string
  tempClass: string
}

export function getWeatherVisual(condition?: string | null): WeatherVisual {
  const c = (condition || '').toLowerCase()

  if (c.includes('thunder') || c.includes('storm') || c.includes('hail')) {
    return {
      icon: (
        <CloudLightning className="h-6 w-6 text-indigo-600 dark:text-indigo-300 miro-weather-icon" />
      ),
      miniIcon: <CloudLightning className="h-3.5 w-3.5 shrink-0" />,
      cardClass:
        'border-indigo-300/60 bg-indigo-50/80 dark:border-indigo-500/35 dark:bg-indigo-950/35',
      badgeClass:
        'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-200',
      tempClass: 'text-indigo-700 dark:text-indigo-300',
    }
  }

  if (c.includes('snow') || c.includes('freezing') || c.includes('blizzard')) {
    return {
      icon: (
        <Snowflake className="h-6 w-6 text-sky-600 dark:text-sky-300 miro-weather-icon" />
      ),
      miniIcon: <Snowflake className="h-3.5 w-3.5 shrink-0" />,
      cardClass:
        'border-sky-300/70 bg-sky-50/85 dark:border-sky-500/35 dark:bg-sky-950/35',
      badgeClass:
        'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-200',
      tempClass: 'text-sky-700 dark:text-sky-300',
    }
  }

  if (c.includes('rain') || c.includes('shower')) {
    return {
      icon: (
        <CloudRain className="h-6 w-6 text-[var(--miro-blue)] miro-weather-icon" />
      ),
      miniIcon: <CloudRain className="h-3.5 w-3.5 shrink-0" />,
      cardClass:
        'border-[var(--miro-blue)]/30 bg-[var(--miro-surface-featured)]',
      badgeClass: 'bg-[var(--miro-surface-featured)] text-[var(--miro-blue)]',
      tempClass: 'text-[var(--miro-blue)]',
    }
  }

  if (c.includes('drizzle')) {
    return {
      icon: (
        <CloudDrizzle className="h-6 w-6 text-[var(--miro-teal)] miro-weather-icon" />
      ),
      miniIcon: <CloudDrizzle className="h-3.5 w-3.5 shrink-0" />,
      cardClass:
        'border-[var(--miro-teal)]/35 bg-[var(--miro-teal-light)]/55',
      badgeClass: 'bg-[var(--miro-teal-light)] text-[var(--miro-moss-dark)]',
      tempClass: 'text-[var(--miro-moss-dark)]',
    }
  }

  if (c.includes('fog') || c.includes('mist') || c.includes('haze')) {
    return {
      icon: (
        <CloudFog className="h-6 w-6 text-[var(--miro-slate)] miro-weather-icon" />
      ),
      miniIcon: <CloudFog className="h-3.5 w-3.5 shrink-0" />,
      cardClass:
        'border-[var(--miro-hairline)] bg-[var(--miro-surface)]',
      badgeClass:
        'bg-[var(--miro-surface)] text-[var(--miro-slate)] border border-[var(--miro-hairline)]',
      tempClass: 'text-[var(--miro-ink)]',
    }
  }

  if (c.includes('partly')) {
    return {
      icon: (
        <CloudSun className="h-6 w-6 text-amber-500 dark:text-amber-300 miro-weather-icon" />
      ),
      miniIcon: <CloudSun className="h-3.5 w-3.5 shrink-0" />,
      cardClass:
        'border-amber-200/80 bg-amber-50/45 dark:border-amber-500/25 dark:bg-amber-950/20',
      badgeClass:
        'bg-amber-100/80 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200',
      tempClass: 'text-[var(--miro-ink-deep)]',
    }
  }

  if (c.includes('clear') || c.includes('sun')) {
    return {
      icon: (
        <Sun className="h-6 w-6 text-amber-500 dark:text-amber-300 miro-weather-icon" />
      ),
      miniIcon: <Sun className="h-3.5 w-3.5 shrink-0" />,
      cardClass:
        'border-[var(--miro-yellow-deep)]/40 bg-[var(--miro-surface-yellow)]',
      badgeClass:
        'bg-[var(--miro-surface-yellow)] text-[var(--miro-yellow-dark)]',
      tempClass: 'text-amber-700 dark:text-amber-300',
    }
  }

  return {
    icon: (
      <Cloud className="h-6 w-6 text-[var(--miro-slate)] miro-weather-icon" />
    ),
    miniIcon: <Cloud className="h-3.5 w-3.5 shrink-0" />,
    cardClass: 'border-[var(--miro-hairline-soft)] bg-[var(--miro-surface)]',
    badgeClass: 'bg-[var(--miro-surface)] text-[var(--miro-slate)]',
    tempClass: 'text-[var(--miro-blue)]',
  }
}