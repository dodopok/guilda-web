// Formas das respostas da API v1 usadas pela interface (datas chegam como texto ISO).

export interface Membership {
  churchId: string
  slug: string
  name: string
  timezone: string
  accentColor: string
  city: string | null
  personId: string
  displayName: string
  roles: string[]
}

export interface MeResponse {
  account: { id: string, displayName: string, login: string | null, isPlatformAdmin: boolean }
  memberships: Membership[]
}

export interface Church {
  id: string
  slug: string
  name: string
  timezone: string
  defaultLocation: string | null
  city: string | null
  reminderEnabled: boolean
  reminderWeekday: number
  reminderTime: string
  reminderWindowDays: number
  confirmationDeadlineHours: number
  liturgics: { linked: boolean, hint: string | null, linkedAt: string | null }
  accentColor: string
  setupCompleted: boolean
}

export interface ChurchInfo {
  church: Church
  me: { personId: string, roles: string[] }
  liturgicalColor: string | null
  whatsappMode: 'disabled' | 'simulation' | 'cloud_api' | 'ycloud' | null
  logoVersion: number | null
  attention: number
  pendingEnrollments: number
}

export interface Task {
  assignmentId: string
  personId: string
  status: 'pending' | 'confirmed' | 'declined'
  rowVersion: number
  service: { id: string, title: string, startsAt: string, localDate: string, time: string, location: string | null, status: string }
  duty: { id: string, name: string, instructions: string | null, ministry: string, kind: string }
  arrivalAt: string | null
  coworkers: { personId: string, displayName: string, duties: string[] }[]
  note: string | null
  respondBy: string
  openSwaps: { id: string, candidateName: string, createdAt: string }[]
}

export interface HomeResponse {
  tasks: Task[]
  swapsWaiting: number
  availability: { month: string, monthLabel: string, deadlineAt: string, responded: boolean, respondedAt: string | null }[]
  isCoordinator: boolean
  serviceLiturgy: Record<string, { color: string | null, season: string | null, sundayName: string | null }>
  nextMonth: { month: string, monthLabel: string, published: boolean, hasServices: boolean }
}

export interface Swap {
  id: string
  status: string
  message: string | null
  createdAt: string
  respondedAt: string | null
  direction: 'received' | 'sent'
  assignmentId: string
  serviceId: string
  fromName: string
  candidateName: string
  dutyName: string
  serviceTitle: string
  startsAt: string
  location: string | null
  arrivalAt: string | null
  coworkers: string[]
}

export interface Ministry { id: string, name: string, description: string | null, position: number }
export interface Duty {
  id: string
  ministryId: string
  name: string
  instructions: string | null
  arrivalMinutesBefore: number | null
  kind: string
  receivesMusicNotice: boolean
  defaultRequiredCount: number
  includeByDefault: boolean
  partKeys: string[]
  coordinationOnly: boolean
  active: boolean
  position: number
}

export interface PersonAdmin {
  id: string
  displayName: string
  phone: string | null
  roles: string[]
  restExempt: boolean
  status: 'active' | 'inactive'
  notes: string | null
  hasAccount: boolean
  consent: { status: string, source: string, updatedAt: string, evidenceNote: string | null } | null
  invite: { createdAt: string, state: 'pending' | 'used' | 'expired' | 'revoked' } | null
  dutyIds: string[]
}

export interface Slot {
  id: string
  serviceId: string
  dutyId: string
  dutyName: string
  dutyKind: string
  position: number
  requiredCount: number
  arrivalAt: string | null
  startsAt: string | null
  endsAt: string | null
  note: string | null
}

export interface ServiceRow {
  id: string
  title: string
  startsAt: string
  endsAt: string
  localDate: string
  month: string
  time: string
  location: string | null
  kind: 'regular' | 'special' | 'short'
  status: 'scheduled' | 'cancelled'
  notes: string | null
  slots: Slot[]
}

export interface Alert {
  type: string
  severity: 'strong' | 'warning' | 'info'
  message: string
  personId?: string
  serviceId?: string
  slotId?: string
  assignmentIds?: string[]
  late?: boolean
}

export interface EditorAssignment { id: string, personId: string, personName: string, status: string, exceptional: boolean, exceptionReason: string | null }
export interface EditorSlot { id: string, dutyId: string, requiredCount: number, arrivalAt: string | null, startsAt: string | null, endsAt: string | null, note: string | null, assignments: EditorAssignment[] }
export interface EditorService {
  id: string
  title: string
  startsAt: string
  endsAt: string
  localDate: string
  time: string
  location: string | null
  kind: string
  status: string
  unavailablePersonIds: string[]
  slots: EditorSlot[]
}
export interface PersonLoad { personId: string, displayName: string, tasks: number, daysServed: number, sundaysServed: number, sundaysFree: number, restExempt: boolean }
export interface ScheduleEditor {
  month: string
  monthLabel: string
  status: 'draft' | 'published'
  version: number
  publishedAt: string | null
  services: EditorService[]
  duties: { id: string, name: string, ministryId: string, kind: string, active: boolean, arrivalMinutesBefore: number | null }[]
  ministries: { id: string, name: string }[]
  people: { id: string, displayName: string, roles: string[], dutyIds: string[] }[]
  alerts: Alert[]
  loads: PersonLoad[]
}

export interface MessageRow {
  id: string
  kind: string
  kindLabel: string
  personId: string | null
  personName: string | null
  toPhoneLast4: string | null
  status: string
  blockedReason: string | null
  blockedReasonText: string | null
  provider: string | null
  attempts: number
  lastError: string | null
  createdAt: string
  sentAt: string | null
  deliveredAt: string | null
  readAt: string | null
  preview: string
}

export type LiturgyPara
  = | { kind: 'sub', text: string }
    | { kind: 'rubric', text: string }
    | { kind: 'say', voice: 'leader' | 'people', lines: string[] }

export interface LiturgyItem {
  id: string
  key: string
  title: string
  kind: string
  subtitle?: string
  section?: string
  slot?: string
  reference?: string
  preacher?: string
  songTitle?: string
  paragraphs: LiturgyPara[]
  people: { name: string, duty: string, status: string, me: boolean }[]
}

export interface LiturgyExplanation {
  date: string
  title: string
  summary: string
  season?: string
  seasonMeaning?: string
  color?: string
  colorSummary?: string
  celebrationSummary?: string
}

export interface LiturgySummary { id: string, date: string, time?: string, title: string, day: string, season?: string }

export interface LiturgyGap { dutyId: string, dutyName: string, slotId: string | null, required: number, needed: number, missingKeys: string[] }

interface LiturgyBase { service: { id: string, title: string, startsAt: string, localDate: string, status: string } }
export type LiturgyView
  = | (LiturgyBase & { status: 'not_linked' })
    | (LiturgyBase & { status: 'not_prepared', explanation: LiturgyExplanation | null })
    | (LiturgyBase & { status: 'ambiguous', explanation: LiturgyExplanation | null, candidates: LiturgySummary[] })
    | (LiturgyBase & {
      status: 'ready'
      manualMatch: boolean
      liturgics: { id: string, title: string, day: string, color: string | null, date: string, time: string | null, revision: string, updatedAt: string }
      explanation: LiturgyExplanation | null
      items: LiturgyItem[]
      myItemIds: string[]
      myDuties: string[]
      gaps: LiturgyGap[]
    })

export interface LiturgicsPart { key: string, title: string, kind: string }
