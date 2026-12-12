import { useTranslation } from "react-i18next"
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"

import { useAuth } from "@/hooks/use-auth"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/shadsnui/card"
import { Switch } from "@/components/shadsnui/switch"
import { Label } from "@/components/shadsnui/label"
import { Button } from "@/components/shadsnui/button"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadsnui/select"
import { Slider } from "@/components/shadsnui/slider"
import { Badge } from "@/components/shadsnui/badge"
import {
  useAdminUiSettings,
  useUpdateAdminUiSettings,
  type MediaDialogDefaultSettings,
} from "@/api/admin-ui-settings"
import { SettingsSection } from "./SettingsSection"
import { toastError, toastSuccess } from "@/lib/toast"
import { getErrorDetail } from "@/lib/api-error"

const DEFAULT_CONVERT_SETTINGS: MediaDialogDefaultSettings = {
  gif_format: "gif",
  video_format: "webm",
  video_codec: "libvpx-vp9",
  audio_codec: "libopus",
  scale: "original",
  poster_scale: "1080p",
  crf: 32,
  video_preset: "veryfast",
  audio_bitrate: "128k",
}

export function MediaSettingsPage() {
  const { t: tr } = useTranslation()
  const { can } = useAuth()
  const canEdit = can("settings.raw.edit") || can("settings.edit") || can("media.edit")
  const { data, isLoading } = useAdminUiSettings()
  const updateMutation = useUpdateAdminUiSettings()

  // Block 1: Modal switch
  const [modalEnabled, setModalEnabled] = useState<boolean>(true)
  const [savedModalEnabled, setSavedModalEnabled] = useState<boolean>(true)

  // Block 2: Default conversion settings
  const [defaults, setDefaults] = useState<MediaDialogDefaultSettings>(DEFAULT_CONVERT_SETTINGS)
  const [savedDefaults, setSavedDefaults] = useState<MediaDialogDefaultSettings>(DEFAULT_CONVERT_SETTINGS)

  useEffect(() => {
    if (data?.mediadialog) {
      const en = data.mediadialog.enabled ?? true
      setModalEnabled(en)
      setSavedModalEnabled(en)

      const def: MediaDialogDefaultSettings = {
        gif_format: data.mediadialog.default?.gif_format || "gif",
        video_format: data.mediadialog.default?.video_format || "webm",
        video_codec: data.mediadialog.default?.video_codec || "libvpx-vp9",
        audio_codec: data.mediadialog.default?.audio_codec || "libopus",
        scale: data.mediadialog.default?.scale || "original",
        poster_scale: data.mediadialog.default?.poster_scale || "1080p",
        crf: data.mediadialog.default?.crf ?? 32,
        video_preset: data.mediadialog.default?.video_preset || "veryfast",
        audio_bitrate: data.mediadialog.default?.audio_bitrate || "128k",
      }
      setDefaults(def)
      setSavedDefaults(def)
    }
  }, [data])

  const isModalDirty = modalEnabled !== savedModalEnabled

  const changedDefaultKeys = (Object.keys(DEFAULT_CONVERT_SETTINGS) as (keyof MediaDialogDefaultSettings)[]).filter(
    (k) => defaults[k] !== savedDefaults[k],
  )
  const isDefaultsDirty = changedDefaultKeys.length > 0

  const handleSaveModal = async () => {
    try {
      await updateMutation.mutateAsync({
        mediadialog: {
          enabled: modalEnabled,
          default: savedDefaults,
        },
      })
      setSavedModalEnabled(modalEnabled)
      toastSuccess(tr("settings:dialogSettingSaved"))
    } catch (e: unknown) {
      toastError(tr("settings:failedToSaveTheSetting"), getErrorDetail(e))
    }
  }

  const handleResetModal = () => {
    setModalEnabled(savedModalEnabled)
  }

  const handleSaveDefaults = async () => {
    try {
      await updateMutation.mutateAsync({
        mediadialog: {
          enabled: savedModalEnabled,
          default: defaults,
        },
      })
      setSavedDefaults(defaults)
      toastSuccess(tr("settings:defaultConversionParametersSaved"))
    } catch (e: unknown) {
      toastError(tr("settings:failedToSaveTheParameters"), getErrorDetail(e))
    }
  }

  const handleResetDefaults = () => {
    setDefaults(savedDefaults)
  }

  return (
    <div className="columns-1 gap-4 xl:columns-2 [&>*]:break-inside-avoid">
      {/* Блок 1: Модальное окно загрузки медиа */}
      <Card className="mb-4 break-inside-avoid flex flex-col">
        <CardHeader>
          <CardTitle>{tr("settings:mediaUploadDialog")}</CardTitle>
          <CardDescription>{tr("settings:controlsWhetherTheConversionParametersDialogIsShown")}</CardDescription>
        </CardHeader>
        <CardContent className="divide-y">
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label htmlFor="modal-toggle" className="flex items-center gap-1.5 font-normal">{tr("settings:showTheSettingsDialog")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:whenDisabledVideosAndGIFsAreConvertedRight")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0 flex justify-end">
              <Switch
                id="modal-toggle"
                disabled={isLoading || !canEdit}
                checked={modalEnabled}
                onCheckedChange={setModalEnabled}
              />
            </div>
          </div>
        </CardContent>
        {canEdit && isModalDirty && (
          <CardFooter className="flex-col items-stretch gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{tr("settings:fieldsChanged1")}</span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleResetModal}
                  disabled={updateMutation.isPending}
                >{tr("common:cancel2")}</Button>
                <Button
                  size="sm"
                  onClick={handleSaveModal}
                  disabled={updateMutation.isPending}
                >
                  {updateMutation.isPending && <Loader2 className="size-4 animate-spin" />}{tr("common:save")}</Button>
              </div>
            </div>
          </CardFooter>
        )}
      </Card>

      {/* Блок 2: Параметры конвертации по умолчанию */}
      <Card className="mb-4 break-inside-avoid flex flex-col">
        <CardHeader>
          <CardTitle>{tr("settings:defaultConversionParameters")}</CardTitle>
          <CardDescription>{tr("settings:initialValuesForTheUploadDialogOrParameters")}</CardDescription>
        </CardHeader>
        <CardContent className="divide-y">
          {/* GIF format */}
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5 font-normal">{tr("settings:gifFormat")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:formatForUploadedAnimatedGIFs")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0">
              <Select
                value={defaults.gif_format}
                onValueChange={(val) => setDefaults((p) => ({ ...p, gif_format: val || "gif" }))}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="gif">{tr("settings:keepGIFOriginalAnimation")}</SelectItem>
                  <SelectItem value="webm">{tr("settings:webmEfficientVideo")}</SelectItem>
                  <SelectItem value="webp">{tr("settings:webpStaticImage")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Video format */}
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5 font-normal">{tr("settings:videoFormat")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:mainFormatForSavingVideoFiles")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0">
              <Select
                value={defaults.video_format}
                onValueChange={(val) => setDefaults((p) => ({ ...p, video_format: val || "webm" }))}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="original">{tr("settings:originalNoReEncodingCopy")}</SelectItem>
                  <SelectItem value="webm">{tr("settings:webmVP9")}</SelectItem>
                  <SelectItem value="mp4">{tr("settings:mp4H264")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Poster scale */}
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5 font-normal">{tr("settings:posterResolution")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:resolutionOfTheGeneratedVideoCover")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0">
              <Select
                value={defaults.poster_scale}
                onValueChange={(val) => setDefaults((p) => ({ ...p, poster_scale: val || "1080p" }))}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="original">{tr("settings:originalUpTo4K8K")}</SelectItem>
                  <SelectItem value="2160p">{tr("common:2160p4KUHD")}</SelectItem>
                  <SelectItem value="1440p">{tr("common:1440p2KQHD")}</SelectItem>
                  <SelectItem value="1080p">{tr("common:1080pFullHD")}</SelectItem>
                  <SelectItem value="720p">{tr("common:720pHD")}</SelectItem>
                  <SelectItem value="480p">{tr("common:480pSD")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Video scale */}
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5 font-normal">{tr("common:videoResolution")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:limitOnTheMaximumVideoResolution")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0">
              <Select
                value={defaults.scale}
                onValueChange={(val) => setDefaults((p) => ({ ...p, scale: val || "original" }))}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="original">{tr("settings:originalNoScaling")}</SelectItem>
                  <SelectItem value="2160p">{tr("common:2160p4KUHD")}</SelectItem>
                  <SelectItem value="1440p">{tr("common:1440p2KQHD")}</SelectItem>
                  <SelectItem value="1080p">{tr("common:1080pFullHD")}</SelectItem>
                  <SelectItem value="720p">{tr("common:720pHD")}</SelectItem>
                  <SelectItem value="480p">{tr("common:480pSD")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Video codec */}
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5 font-normal">{tr("settings:videoCodec")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:codecForReEncodingTheVideoTrack")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0">
              <Select
                value={defaults.video_codec}
                onValueChange={(val) => setDefaults((p) => ({ ...p, video_codec: val || "libvpx-vp9" }))}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="libvpx-vp9">{tr("settings:vp9LibvpxVp9")}</SelectItem>
                  <SelectItem value="libx264">{tr("settings:h264Libx264")}</SelectItem>
                  <SelectItem value="copy">{tr("settings:copyWithoutCompressionCopy")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Audio codec */}
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5 font-normal">{tr("settings:audioCodec")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:codecForTheAudioTrack")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0">
              <Select
                value={defaults.audio_codec}
                onValueChange={(val) => setDefaults((p) => ({ ...p, audio_codec: val || "libopus" }))}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="libopus">{tr("settings:opusLibopus")}</SelectItem>
                  <SelectItem value="aac">{tr("settings:aacAac")}</SelectItem>
                  <SelectItem value="copy">{tr("settings:copyStreamCopy")}</SelectItem>
                  <SelectItem value="none">{tr("settings:noSoundRemoveAudio")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Video preset */}
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5 font-normal">{tr("settings:x264EncodingPreset")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:videoStreamCompressionSpeedAffectsCPULoad")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0">
              <Select
                value={defaults.video_preset || "veryfast"}
                onValueChange={(val) => setDefaults((p) => ({ ...p, video_preset: val || "veryfast" }))}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ultrafast">{tr("settings:ultrafastMinimalLoad")}</SelectItem>
                  <SelectItem value="superfast">{tr("common:superfast")}</SelectItem>
                  <SelectItem value="veryfast">{tr("common:veryfastRecommended")}</SelectItem>
                  <SelectItem value="faster">{tr("common:faster")}</SelectItem>
                  <SelectItem value="fast">{tr("common:fast")}</SelectItem>
                  <SelectItem value="medium">{tr("common:mediumBalanced")}</SelectItem>
                  <SelectItem value="slow">{tr("settings:slowHighDensity")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Audio bitrate */}
          <div className="flex items-center justify-between gap-6 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <Label className="flex items-center gap-1.5 font-normal">{tr("settings:audioBitrate")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:audioTrackCompressionQualityAACOpus")}</p>
            </div>
            <div className="w-full max-w-56 shrink-0">
              <Select
                value={defaults.audio_bitrate || "128k"}
                onValueChange={(val) => setDefaults((p) => ({ ...p, audio_bitrate: val || "128k" }))}
              >
                <SelectTrigger className="w-full h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="64k">{tr("settings:64KbpsSpeechMinimum")}</SelectItem>
                  <SelectItem value="96k">{tr("common:96Kbps")}</SelectItem>
                  <SelectItem value="128k">{tr("common:128KbpsStandard")}</SelectItem>
                  <SelectItem value="192k">{tr("settings:192KbpsHighQuality")}</SelectItem>
                  <SelectItem value="256k">{tr("common:256Kbps")}</SelectItem>
                  <SelectItem value="320k">{tr("settings:320KbpsMaximum")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* CRF Quality Slider */}
          <div className="space-y-2 py-3 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between">
              <div>
                <Label className="flex items-center gap-1.5 font-normal">{tr("settings:compressionQualityCRF")}</Label>
                <p className="text-xs text-muted-foreground mt-0.5">{tr("settings:balanceBetweenSizeAndQualityLowerIsBetter")}</p>
              </div>
              <Badge variant="outline" className="font-mono text-xs">{tr("settings:crf")} {defaults.crf}
              </Badge>
            </div>
            <div className="pt-2">
              <Slider
                value={[defaults.crf]}
                min={18}
                max={38}
                step={1}
                onValueChange={(val) => {
                  const num = Array.isArray(val) ? val[0] : Number(val)
                  setDefaults((p) => ({ ...p, crf: num }))
                }}
              />
              <div className="flex justify-between text-[10px] text-muted-foreground pt-1.5">
                <span>{tr("settings:18BestQuality")}</span>
                <span>{tr("settings:28Balanced")}</span>
                <span>{tr("settings:38MaximumCompression")}</span>
              </div>
            </div>
          </div>
        </CardContent>

        {canEdit && isDefaultsDirty && (
          <CardFooter className="flex-col items-stretch gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">{tr("settings:fieldsChanged")} {changedDefaultKeys.length}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={handleResetDefaults}
                  disabled={updateMutation.isPending}
                >{tr("common:cancel2")}</Button>
                <Button
                  size="sm"
                  onClick={handleSaveDefaults}
                  disabled={updateMutation.isPending}
                >
                  {updateMutation.isPending && <Loader2 className="size-4 animate-spin" />}{tr("common:save")}</Button>
              </div>
            </div>
          </CardFooter>
        )}
      </Card>

      {/* Блок 3: Ограничения медиа (перенесено из /settings/general) */}
      <SettingsSection
        title={tr("settings:mediaLimits")}
        description={tr("settings:limitsOnFileUploadsAndStorageByUsers")}
        fields={[
          {
            key: "media.convert_timeout_sec",
            label: tr("settings:ffmpegConversionTimeout"),
            kind: "number",
            suffix: tr("settings:s"),
            placeholder: "1800",
            hint: tr("settings:maximumFFmpegConversionTime0DisablesTheTimeout"),
          },
          {
            key: "media.quota.image_bytes",
            label: tr("settings:storageQuotaPhoto"),
            kind: "number",
            suffix: tr("settings:bytes"),
            placeholder: "52428800",
            hint: tr("settings:totalFileSizeOfAnAccountWithoutThe"),
          },
          {
            key: "media.quota.video_bytes",
            label: tr("settings:storageQuotaVideo"),
            kind: "number",
            suffix: tr("settings:bytes"),
            placeholder: "2147483648",
            hint: tr("settings:theSameForAccountsWithTheMediaUpload"),
          },
          {
            key: "media.small_max_bytes",
            label: tr("settings:fileSizePhoto"),
            kind: "number",
            suffix: tr("settings:bytes"),
            hint: tr("settings:capForASingleUploadWithoutTheMedia"),
          },
          {
            key: "media.max_bytes",
            label: tr("settings:fileSizeVideo"),
            kind: "number",
            suffix: tr("settings:bytes"),
            hint: tr("settings:capForASingleUploadWithTheMedia"),
          },
          {
            key: "media.uploads_per_hour",
            label: tr("settings:uploadsPerHour"),
            kind: "number",
            hint: tr("settings:doesNotApplyToAccountsWithTheMedia"),
          },
          {
            key: "user.media.limit",
            label: tr("settings:filesPerAccount"),
            kind: "number",
            hint: tr("settings:hardRefusalWhenExceededOldFilesAreNot"),
          },
        ]}
      />
    </div>
  )
}
