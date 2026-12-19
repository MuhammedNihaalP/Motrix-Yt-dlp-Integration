import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@renderer/components/ui/form'
import { Input } from '@renderer/components/ui/input'
import { useFormContext } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import type { IntegrationFormValues } from './integration-dialog'

export function YtdlpCookiesField() {
  const { t } = useTranslation()
  const form = useFormContext<IntegrationFormValues>()
  return (
    <FormField
      control={form.control}
      name="media.ytdlpCookies"
      render={({ field }) => (
        <FormItem className="grid min-w-0 gap-1.5">
          <FormLabel>{t('settings.integration.ytdlp.cookiesLabel')}</FormLabel>
          <FormControl>
            <Input
              {...field}
              dir="ltr"
              spellCheck={false}
              data-testid="ytdlp-cookies-input"
              className="h-8 font-mono text-xs md:text-xs"
              placeholder={t('settings.integration.ytdlp.cookiesPlaceholder')}
            />
          </FormControl>
          <FormDescription className="text-xs">
            {t('settings.integration.ytdlp.cookiesHint')}
          </FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}