import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Construction,
  Droplets,
  HelpCircle,
  ImagePlus,
  Layers,
  Lightbulb,
  ThumbsUp,
  Trash2,
  Waves,
  X,
} from 'lucide-react';
import React, { useEffect, useState } from 'react';
import {
  ApiError,
  markIssueAffected,
  reports as reportsApi,
} from '../api/client.js';
import type {
  Issue,
  IssueCategory,
  SubmitReportResponse,
} from '../types.ts';
import {
  CATEGORY_LABELS,
  KOLHAPUR_CENTER,
  SEVERITY_LABELS,
  STATUS_LABELS,
} from '../utils/format.ts';
import { LeafletPinPickerMap } from './LeafletPinPickerMap.tsx';
import { Badge, Button, Card } from './ui/index.ts';

interface ReportFormViewProps {
  existingIssues: Issue[];
  token: string | null;
  onReportSubmitted: (res: SubmitReportResponse) => void;
  onIssueAffected: (issue: Issue) => void;
  onInspectIssue: (issueId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'info' | 'error') => void;
}

const CATEGORY_CARDS: Array<{
  id: IssueCategory;
  title: string;
  subtitle: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'pothole',
    title: 'Pothole & Road Damage',
    subtitle: 'Asphalt craters, sunken trenches, broken edges',
    Icon: Construction,
  },
  {
    id: 'garbage',
    title: 'Garbage & Sanitation',
    subtitle: 'Overflowing bins, uncollected waste piles',
    Icon: Trash2,
  },
  {
    id: 'streetlight',
    title: 'Streetlight Outage',
    subtitle: 'Dark poles, flickering lamps, feeder faults',
    Icon: Lightbulb,
  },
  {
    id: 'water_leak',
    title: 'Water Pipe Leakage',
    subtitle: 'Burst supply mains, roadside valve seepage',
    Icon: Droplets,
  },
  {
    id: 'drainage',
    title: 'Drainage Blockage',
    subtitle: 'Clogged storm grates, overflowing manholes',
    Icon: Waves,
  },
  {
    id: 'other',
    title: 'Other Civic Issue',
    subtitle: 'Signage, sidewalks, trees, public utilities',
    Icon: HelpCircle,
  },
];

const STEPS = [
  { number: 1, label: 'Category' },
  { number: 2, label: 'Location & Details' },
  { number: 3, label: 'Review & Submit' },
] as const;

const MAX_PHOTOS = 2;
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

export const ReportFormView: React.FC<ReportFormViewProps> = ({
  existingIssues,
  token,
  onReportSubmitted,
  onIssueAffected,
  onInspectIssue,
  onNotify,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);

  const [category, setCategory] = useState<IssueCategory>('pothole');
  const [description, setDescription] = useState('');
  const [lat, setLat] = useState(KOLHAPUR_CENTER.lat);
  const [lng, setLng] = useState(KOLHAPUR_CENTER.lng);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [imagePreviewUrls, setImagePreviewUrls] = useState<string[]>([]);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const previewUrlsRef = React.useRef<string[]>([]);
  previewUrlsRef.current = imagePreviewUrls;

  const [similarIssues, setSimilarIssues] = useState<Issue[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [confirmedIssue, setConfirmedIssue] = useState<Issue | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SubmitReportResponse | null>(null);

  useEffect(() => {
    if (step < 2) return;
    const timer = setTimeout(() => {
      setPreviewLoading(true);
      reportsApi
        .preview({ lat, lng, category, description })
        .then((res) => setSimilarIssues(res.similar_issues))
        .catch(() => setSimilarIssues([]))
        .finally(() => setPreviewLoading(false));
    }, 240);
    return () => clearTimeout(timer);
  }, [step, lat, lng, category, description]);

  useEffect(() => {
    return () => {
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (selected.length === 0) return;

    let nextError: string | null = null;
    const accepted: File[] = [];

    for (const file of selected) {
      if (imageFiles.length + accepted.length >= MAX_PHOTOS) {
        nextError = 'You can attach up to 2 photos.';
        continue;
      }
      if (file.size > MAX_PHOTO_BYTES) {
        nextError = 'Each photo must be 2 MB or smaller.';
        continue;
      }
      accepted.push(file);
    }

    if (accepted.length > 0) {
      const newUrls = accepted.map((file) => URL.createObjectURL(file));
      setImageFiles((prev) => [...prev, ...accepted]);
      setImagePreviewUrls((prev) => [...prev, ...newUrls]);
    }
    setPhotoError(nextError);
  }

  function removePhoto(index: number) {
    URL.revokeObjectURL(imagePreviewUrls[index]);
    setImageFiles((prev) => prev.filter((_, i) => i !== index));
    setImagePreviewUrls((prev) => prev.filter((_, i) => i !== index));
    setPhotoError(null);
  }

  function clearPhotos() {
    imagePreviewUrls.forEach((url) => URL.revokeObjectURL(url));
    setImageFiles([]);
    setImagePreviewUrls([]);
    setPhotoError(null);
  }

  async function handleConfirmAffected(issueId: string) {
    setConfirmingId(issueId);
    setError(null);
    try {
      const res = await markIssueAffected(issueId);
      onIssueAffected(res.issue);
      setSimilarIssues((prev) =>
        prev.map((i) => (i.id === res.issue.id ? res.issue : i))
      );
      setConfirmedIssue(res.issue);
      onNotify(
        'Confirmed! Your voice was added to the existing issue.',
        'success'
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Failed to record confirmation'
      );
    } finally {
      setConfirmingId(null);
    }
  }

  async function handleSubmit() {
    setError(null);
    setSubmitting(true);

    try {
      const res = await reportsApi.submit(
        { description, category, lat, lng, images: imageFiles },
        token
      );
      setResult(res);
      onReportSubmitted(res);
      onNotify(
        res.merged
          ? 'Report combined with nearby complaints.'
          : 'New civic issue created.',
        'success'
      );
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Failed to submit report'
      );
    } finally {
      setSubmitting(false);
    }
  }

  function resetWizard() {
    setStep(1);
    setCategory('pothole');
    setDescription('');
    setLat(KOLHAPUR_CENTER.lat);
    setLng(KOLHAPUR_CENTER.lng);
    clearPhotos();
    setSimilarIssues([]);
    setConfirmedIssue(null);
    setResult(null);
    setError(null);
  }

  const selectedCategoryMeta =
    CATEGORY_CARDS.find((c) => c.id === category) ?? CATEGORY_CARDS[0];

  // Success screen after submission or direct "same problem" confirmation
  if (result) {
    const othersCount = Math.max(1, result.issue.report_count - 1);
    return (
      <div className="max-w-2xl mx-auto py-8 animate-merge-settle">
        <Card padding="lg" className="space-y-6">
          <div className="flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border ${
                result.merged
                  ? 'bg-[#FBF0EC] border-[#F2D6CC] text-[#D97757]'
                  : 'bg-[#EBF4EE] border-[#CFE3D6] text-[#2F6844]'
              }`}
            >
              {result.merged ? (
                <Layers className="w-6 h-6" />
              ) : (
                <CheckCircle2 className="w-6 h-6" />
              )}
            </div>

            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={result.merged ? 'accent' : 'resolved'}>
                  {result.merged ? 'Merged Complaint' : 'New Trackable Issue'}
                </Badge>
                <Badge tone={result.issue.severity_label}>
                  {SEVERITY_LABELS[result.issue.severity_label]} ·{' '}
                  <span className="ml-1 font-mono tabular-nums">
                    {result.issue.severity_score}/100
                  </span>
                </Badge>
              </div>

              <h1 className="text-2xl sm:text-3xl font-medium text-[#1F1E1D] leading-snug">
                {result.merged
                  ? `Your report was combined with ${othersCount} ${
                      othersCount === 1 ? 'other' : 'others'
                    } into one issue`
                  : 'New issue created'}
              </h1>

              <p className="text-sm text-[#57544F] leading-relaxed">
                {result.merged
                  ? `CivicPulse matched your report to an active ${CATEGORY_LABELS[
                      result.issue.category
                    ].toLowerCase()} record in ${
                      result.issue.address_hint
                    }, elevating its collective priority.`
                  : `Your report has been logged at ${result.issue.address_hint} and routed to ${result.issue.department}.`}
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-[#FAF9F5] border border-[#E5E2DC] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 min-w-0">
              <p className="text-xs font-mono tabular-nums text-[#757169]">
                Issue #{result.issue.id} · {result.issue.report_count} reports ·{' '}
                {result.issue.affected_count} affected
              </p>
              <button
                type="button"
                onClick={() => onInspectIssue(result.issue.id)}
                className="text-left text-sm font-medium text-[#D97757] hover:underline inline-flex items-center gap-1.5 cursor-pointer"
              >
                {result.issue.title}
                <ArrowRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => onInspectIssue(result.issue.id)}
            >
              Open Issue Record
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E5E2DC]">
            <Button variant="ghost" onClick={resetWizard}>
              Report another problem
            </Button>
            <Button onClick={() => onInspectIssue(result.issue.id)}>
              View live issue timeline
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-8 animate-fade-in">
      {/* Header & 3-Step Progress Indicator */}
      <div className="space-y-6 border-b border-[#E5E2DC] pb-6">
        <div>
          <h1 className="text-3xl font-medium text-[#1F1E1D]">
            Report an issue
          </h1>
          <p className="mt-1.5 text-sm text-[#57544F] max-w-2xl">
            Three quick steps to log a civic problem in Kolhapur. Similar
            complaints nearby are combined automatically.
          </p>
        </div>

        <nav aria-label="Report progress" className="grid grid-cols-3 gap-3">
          {STEPS.map((s) => {
            const isCompleted = step > s.number;
            const isCurrent = step === s.number;
            const canClickBack = s.number < step;

            return (
              <button
                key={s.number}
                type="button"
                disabled={!canClickBack}
                onClick={() => {
                  if (canClickBack) setStep(s.number as 1 | 2 | 3);
                }}
                className={`flex items-center gap-3 px-4 py-3 rounded-2xl border text-left transition-all duration-150 ${
                  isCurrent
                    ? 'bg-white border-[#D97757]'
                    : isCompleted
                    ? 'bg-white border-[#E5E2DC] hover:border-[#D6D2C9] cursor-pointer'
                    : 'bg-[#F5F3EC] border-[#E5E2DC] opacity-70 cursor-default'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full text-xs font-mono tabular-nums flex items-center justify-center shrink-0 transition-colors ${
                    isCurrent
                      ? 'bg-[#D97757] text-white'
                      : isCompleted
                      ? 'bg-[#EBF4EE] text-[#2F6844] border border-[#CFE3D6]'
                      : 'bg-[#EAE6DC] text-[#757169]'
                  }`}
                >
                  {isCompleted ? <Check className="w-3.5 h-3.5" /> : s.number}
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] text-[#757169] font-mono tabular-nums">
                    Step {s.number} of 3
                  </p>
                  <p className="text-xs sm:text-sm font-medium text-[#1F1E1D] truncate">
                    {s.label}
                  </p>
                </div>
              </button>
            );
          })}
        </nav>
      </div>

      {/* STEP 1: Category Icon Cards */}
      {step === 1 && (
        <div className="space-y-6 animate-fade-in">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {CATEGORY_CARDS.map((card) => {
              const Icon = card.Icon;
              const selected = category === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => setCategory(card.id)}
                  className={`p-6 rounded-2xl border text-left transition-all duration-150 cursor-pointer flex flex-col gap-4 ${
                    selected
                      ? 'bg-white border-[#D97757] ring-2 ring-[#D97757]/15'
                      : 'bg-white border-[#E5E2DC] hover:border-[#CFC9BC] hover:bg-[#FCFBF8]'
                  }`}
                >
                  <div
                    className={`w-11 h-11 rounded-xl flex items-center justify-center border transition-colors ${
                      selected
                        ? 'bg-[#FBF0EC] border-[#F2D6CC] text-[#D97757]'
                        : 'bg-[#F5F3EC] border-[#E5E2DC] text-[#57544F]'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-base font-medium text-[#1F1E1D]">
                      {card.title}
                    </p>
                    <p className="text-xs text-[#757169] leading-relaxed">
                      {card.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex justify-end pt-2">
            <Button size="lg" onClick={() => setStep(2)}>
              Continue to Location &amp; Details
              <ArrowRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {/* STEP 2: Leaflet Map + Description + Photo + Live Nearby Preview */}
      {step === 2 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start animate-fade-in">
          <div className="lg:col-span-7 space-y-4">
            <Card padding="md" className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-medium text-[#1F1E1D]">
                  Pin the location in Kolhapur
                </h2>
                <Badge tone="accent">
                  {CATEGORY_LABELS[category]}
                </Badge>
              </div>
              <LeafletPinPickerMap
                lat={lat}
                lng={lng}
                onChangeCoordinates={(nextLat, nextLng) => {
                  setLat(nextLat);
                  setLng(nextLng);
                  setConfirmedIssue(null);
                }}
                existingIssues={existingIssues}
                onNotify={onNotify}
              />
            </Card>
          </div>

          <div className="lg:col-span-5 space-y-5">
            <Card className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="wizard-description"
                  className="block text-xs font-medium text-[#57544F]"
                >
                  Describe the problem
                </label>
                <textarea
                  id="wizard-description"
                  rows={4}
                  required
                  minLength={8}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Mention nearby landmarks, severity, or how long it has persisted..."
                  className="w-full px-3.5 py-2.5 text-sm bg-white text-[#1F1E1D] placeholder:text-[#969188] border border-[#E5E2DC] rounded-xl transition-colors focus:outline-none focus:border-[#D97757] focus:ring-2 focus:ring-[#D97757]/15"
                />
                <p className="text-[11px] text-[#757169]">
                  {description.trim().length < 8
                    ? `Minimum 8 characters (${description.trim().length}/8)`
                    : 'Description ready'}
                </p>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="wizard-photo"
                  className="block text-xs font-medium text-[#57544F]"
                >
                  Photo evidence (optional)
                </label>
                {imagePreviewUrls.length < MAX_PHOTOS && (
                  <label
                    htmlFor="wizard-photo"
                    className="flex items-center justify-center gap-2 px-4 py-3 border border-dashed border-[#D6D2C9] rounded-xl text-xs font-medium text-[#57544F] hover:border-[#D97757] hover:text-[#1F1E1D] cursor-pointer transition-colors bg-[#FAF9F5]"
                  >
                    <ImagePlus className="w-4 h-4" />
                    Attach JPEG, PNG, or WebP photo
                  </label>
                )}
                {imagePreviewUrls.length > 0 && (
                  <div className="grid grid-cols-2 gap-2">
                    {imagePreviewUrls.map((url, idx) => (
                      <div
                        key={url}
                        className="relative border border-[#E5E2DC] rounded-xl overflow-hidden bg-[#F5F3EC]"
                      >
                        <img
                          src={url}
                          alt={`Uploaded issue preview ${idx + 1}`}
                          className="w-full h-24 object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => removePhoto(idx)}
                          className="absolute top-2 right-2 p-1.5 rounded-lg bg-[#1F1E1D]/75 text-white hover:bg-[#1F1E1D] transition-colors cursor-pointer"
                          aria-label={`Remove attached photo ${idx + 1}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                {photoError && (
                  <p
                    role="alert"
                    className="text-xs text-[#9E3524] bg-[#FCECE9] border border-[#F2CFC8] rounded-xl px-3.5 py-2.5"
                  >
                    {photoError}
                  </p>
                )}
                <input
                  id="wizard-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  multiple
                  disabled={imageFiles.length >= MAX_PHOTOS}
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-2">
                <Button variant="ghost" onClick={() => setStep(1)}>
                  <ArrowLeft className="w-4 h-4" />
                  Back
                </Button>
                <Button
                  disabled={description.trim().length < 8}
                  onClick={() => setStep(3)}
                >
                  Review &amp; Submit
                  <ArrowRight className="w-4 h-4" />
                </Button>
              </div>
            </Card>

            {/* Live "Similar problems already reported nearby" card */}
            <Card tone="tinted" className="space-y-3 transition-all duration-200">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-medium text-[#1F1E1D]">
                  Similar problems already reported nearby
                </h3>
                {previewLoading && (
                  <span className="text-[11px] text-[#757169]">Checking...</span>
                )}
              </div>

              {confirmedIssue && (
                <div className="p-3.5 rounded-xl bg-[#EBF4EE] border border-[#CFE3D6] text-xs text-[#2F6844] space-y-2 animate-fade-in">
                  <p className="font-medium">
                    Confirmed! You&apos;ve been added to &ldquo;
                    {confirmedIssue.title}&rdquo; ({confirmedIssue.affected_count}{' '}
                    affected).
                  </p>
                  <button
                    type="button"
                    onClick={() => onInspectIssue(confirmedIssue.id)}
                    className="font-medium underline cursor-pointer"
                  >
                    Open issue record →
                  </button>
                </div>
              )}

              {similarIssues.length === 0 ? (
                <p className="text-xs text-[#57544F] leading-relaxed">
                  No open matching reports found nearby. Proceeding will create
                  a new trackable issue.
                </p>
              ) : (
                <div className="divide-y divide-[#E5E2DC]">
                  {similarIssues.map((iss) => (
                    <div
                      key={iss.id}
                      className="py-3 first:pt-0 last:pb-0 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onInspectIssue(iss.id)}
                          className="text-left text-xs font-medium text-[#1F1E1D] hover:text-[#D97757] transition-colors cursor-pointer"
                        >
                          {iss.title}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={iss.status}>
                          {STATUS_LABELS[iss.status]}
                        </Badge>
                        <Badge tone={iss.severity_label}>
                          {SEVERITY_LABELS[iss.severity_label]} ·{' '}
                          {iss.severity_score}
                        </Badge>
                        <span className="text-[11px] font-mono tabular-nums text-[#757169]">
                          {iss.report_count} reports · {iss.affected_count}{' '}
                          affected
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-0.5">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={confirmingId === iss.id}
                          onClick={() => handleConfirmAffected(iss.id)}
                        >
                          <ThumbsUp className="w-3.5 h-3.5 text-[#D97757]" />
                          {confirmingId === iss.id
                            ? 'Confirming...'
                            : "This is the same problem, I'm affected too"}
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* STEP 3: Review & Submit */}
      {step === 3 && (
        <div className="max-w-2xl mx-auto space-y-6 animate-fade-in">
          <Card padding="lg" className="space-y-6">
            <div className="space-y-1 border-b border-[#E5E2DC] pb-4">
              <h2 className="text-2xl font-medium text-[#1F1E1D]">
                Review your report
              </h2>
              <p className="text-xs text-[#757169]">
                Confirm the details below before submitting to Kolhapur
                Municipal Intake.
              </p>
            </div>

            <dl className="space-y-4 text-sm">
              <div className="flex items-start justify-between gap-4">
                <dt className="text-xs font-medium text-[#757169]">Category</dt>
                <dd className="flex items-center gap-2 font-medium text-[#1F1E1D]">
                  <selectedCategoryMeta.Icon className="w-4 h-4 text-[#D97757]" />
                  {selectedCategoryMeta.title}
                </dd>
              </div>

              <div className="flex items-start justify-between gap-4">
                <dt className="text-xs font-medium text-[#757169]">
                  Coordinates
                </dt>
                <dd className="font-mono tabular-nums text-xs text-[#1F1E1D]">
                  {lat.toFixed(5)}, {lng.toFixed(5)}
                </dd>
              </div>

              <div className="space-y-1.5 pt-2 border-t border-[#E5E2DC]">
                <dt className="text-xs font-medium text-[#757169]">
                  Description
                </dt>
                <dd className="text-sm text-[#1F1E1D] leading-relaxed bg-[#FAF9F5] border border-[#E5E2DC] rounded-xl p-3.5">
                  {description}
                </dd>
              </div>

              {imagePreviewUrls.length > 0 && (
                <div className="space-y-1.5">
                  <dt className="text-xs font-medium text-[#757169]">
                    {imagePreviewUrls.length === 1
                      ? 'Attached Photo'
                      : 'Attached Photos'}
                  </dt>
                  <dd className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {imagePreviewUrls.map((url, idx) => (
                      <img
                        key={url}
                        src={url}
                        alt={`Attached evidence ${idx + 1}`}
                        className="h-44 w-full object-cover rounded-xl border border-[#E5E2DC]"
                      />
                    ))}
                  </dd>
                </div>
              )}
            </dl>

            {similarIssues.length > 0 && (
              <div className="p-3.5 rounded-xl bg-[#FBF0EC]/60 border border-[#F2D6CC] text-xs text-[#8F4329]">
                {similarIssues.length} active nearby{' '}
                {similarIssues.length === 1 ? 'issue matches' : 'issues match'}{' '}
                this location. If within the same cluster, CivicPulse will
                automatically merge your report so priority increases cleanly.
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 text-xs text-[#9E3524] bg-[#FCECE9] border border-[#F2CFC8] rounded-xl px-3.5 py-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-[#E5E2DC]">
              <Button variant="ghost" onClick={() => setStep(2)}>
                <ArrowLeft className="w-4 h-4" />
                Edit details
              </Button>
              <Button size="lg" disabled={submitting} onClick={handleSubmit}>
                {submitting ? 'Submitting...' : 'Submit report'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
};
