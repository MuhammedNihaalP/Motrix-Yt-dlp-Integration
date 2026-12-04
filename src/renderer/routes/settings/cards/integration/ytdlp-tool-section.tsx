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

export function YtDlpToolSection() {
  const { t } = useTranslation()
  const form = useFormContext<IntegrationFormValues>()
  return (
    <FormField
      control={form.control}
      name="media.ytdlpBinaryPath"
      render={({ field }) => (
        <FormItem className="flex flex-col gap-1.5">
          <FormLabel>{t('settings.integration.ytdlp.pathLabel')}</FormLabel>
          <FormControl>
            <Input
              {...field}
              data-testid="ytdlp-binary-path-input"
              className="h-8 font-mono text-xs"
              placeholder={t('settings.integration.ytdlp.pathPlaceholder')}
            />
          </FormControl>
          <FormDescription>
            {t('settings.integration.ytdlp.pathHint')}
          </FormDescription>
          <FormMessage />
        </FormItem>
      )}
    />
  )
}
