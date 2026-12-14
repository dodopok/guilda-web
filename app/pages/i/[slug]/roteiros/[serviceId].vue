<script setup lang="ts">
import type { LiturgyItem, LiturgyView, Task } from '~/types'

// Liturgia de um culto: as partes da pessoa primeiro, com o texto inteiro, depois o culto
// todo com quem faz cada parte e o "Sobre este domingo". O texto vem do Liturgics; a Guilda
// só diz quem faz cada parte.
useHead({ title: 'Liturgia do culto' })
const route = useRoute()
const serviceId = computed(() => String(route.params.serviceId))
const { capi, tz, link, info, isCoordinator } = useChurch()
const toast = useToast()

const { data, refresh, error } = await useAsyncData(() => `liturgy-${serviceId.value}`, () => capi<LiturgyView>(`/services/${serviceId.value}/liturgy`), { watch: [serviceId] })
const { data: myTasks } = await useAsyncData(() => `liturgy-my-tasks-${serviceId.value}`, () => capi<{ tasks: Task[] }>('/me/tasks?past=1').catch(() => ({ tasks: [] })), { watch: [serviceId] })
const tasksHere = computed(() => (myTasks.value?.tasks ?? []).filter((t) => t.service.id === serviceId.value && t.status !== 'declined'))
const arrival = computed(() => {
  const times = tasksHere.value.map((t) => t.arrivalAt).filter((x): x is string => Boolean(x)).sort()
  return times[0] ? time(times[0], tz.value) : null
})
const location = computed(() => tasksHere.value[0]?.service.location ?? info.value?.church.defaultLocation ?? null)

const ready = computed(() => (data.value?.status === 'ready' ? data.value : null))
const explanation = computed(() => (data.value && 'explanation' in data.value ? data.value.explanation : null))
const mine = computed(() => (ready.value ? ready.value.items.filter((i) => ready.value!.myItemIds.includes(i.id)) : []))

const KIND: Record<string, string> = { reading: 'Leitura', psalm: 'Salmo', song: 'Música', sermon: 'Sermão', collect: 'Coleta', offering: 'Ofertório' }
const open = ref<Set<string>>(new Set())
function toggle(id: string) {
  const next = new Set(open.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  open.value = next
}
const hasText = (i: LiturgyItem) => i.paragraphs.length > 0
const who = (i: LiturgyItem) => i.people.map((p) => (p.me ? 'você' : p.name)).join(', ')

// Coordenação: escolher o culto do Liturgics quando há mais de um no dia, e ajustar vagas.
const busy = ref(false)
async function chooseMatch(id: string | null) {
  busy.value = true
  try {
    await capi(`/services/${serviceId.value}/liturgy-match`, { method: 'PUT', body: { liturgicsServiceId: id } })
    await refresh()
  } catch (e) {
    toast.error(e)
  } finally {
    busy.value = false
  }
}
const fixable = computed(() => (ready.value?.gaps ?? []).filter((g) => g.needed > g.required))
async function fitSlots() {
  busy.value = true
  try {
    const r = await capi<{ changed: { dutyName: string, requiredCount: number }[] }>(`/services/${serviceId.value}/liturgy-fit`, { method: 'POST' })
    toast.ok(r.changed.length ? `Vagas ajustadas: ${r.changed.map((c) => `${c.dutyName} (${c.requiredCount})`).join(', ')}. Agora é escalar.` : 'As vagas já estavam certas.')
    await refresh()
  } catch (e) {
    toast.error(e)
  } finally {
    busy.value = false
  }
}
function printPage() {
  window.print()
}
</script>

<template>
  <section class="stack-md script-page">
    <p
      v-if="error"
      class="panel panel--no"
    >
      {{ apiErrorMessage(error) }}
    </p>
    <template v-if="data">
      <div>
        <p
          class="eyebrow row"
          style="gap:8px"
        >
          <span
            v-if="ready?.liturgics.color"
            class="dot"
            :style="{ background: liturgicalHex(ready.liturgics.color) ?? 'var(--muted)' }"
          />
          <span>{{ ready?.liturgics.day || 'Liturgia do culto' }}</span>
        </p>
        <h1 class="h1--sm">
          Culto de {{ longDate(data.service.startsAt, tz) }}
        </h1>
        <p class="lede">
          {{ data.service.title }} · {{ time(data.service.startsAt, tz) }}<template v-if="location">
            · {{ location }}
          </template>
        </p>
      </div>

      <!-- Sem ligação, sem culto preparado ou com dois cultos no dia -->
      <div
        v-if="data.status === 'not_linked'"
        class="card--dashed"
      >
        <p
          class="strong"
          style="font-size:18px"
        >
          A liturgia ainda não está ligada
        </p>
        <p
          class="soft"
          style="margin:6px auto 0;max-width:420px"
        >
          O texto do culto vem do Liturgics. {{ isCoordinator ? 'Cole o código do Liturgics em Configurações para ligar.' : 'A coordenação ainda vai ligar.' }}
        </p>
        <NuxtLink
          v-if="isCoordinator"
          :to="link('/coordenacao/configuracoes?editar=liturgy')"
          class="btn btn--md"
          style="margin-top:16px"
        >
          Ligar ao Liturgics
        </NuxtLink>
      </div>
      <div
        v-else-if="data.status === 'not_prepared' || (data.status === 'ambiguous' && !isCoordinator)"
        class="card--dashed"
      >
        <p
          class="strong"
          style="font-size:18px"
        >
          A liturgia deste culto ainda não foi preparada
        </p>
        <p
          class="soft"
          style="margin:6px auto 0;max-width:420px"
        >
          Assim que a liturgia for montada no Liturgics, o texto de cada parte aparece aqui.
        </p>
      </div>
      <div
        v-else-if="data.status === 'ambiguous'"
        class="card stack-sm"
      >
        <p class="strong">
          Há mais de um culto neste dia no Liturgics. Qual é este?
        </p>
        <button
          v-for="c in data.candidates"
          :key="c.id"
          type="button"
          class="btn btn--soft btn--sm"
          :disabled="busy"
          @click="chooseMatch(c.id)"
        >
          {{ c.title }}<template v-if="c.time">
            · {{ hhmm(c.time) }}
          </template>
        </button>
      </div>

      <template v-if="ready">
        <!-- Coordenação: partes sem gente -->
        <div
          v-if="isCoordinator && ready.gaps.length"
          class="panel panel--wait stack-sm no-print"
          role="status"
        >
          <p class="strong">
            Faltam pessoas para algumas partes
          </p>
          <ul style="margin:0;padding-left:18px">
            <li
              v-for="g in ready.gaps"
              :key="g.dutyId"
            >
              {{ g.dutyName }}: {{ g.missingKeys.map((k) => ready!.items.find((i) => i.key === k)?.title ?? k).join(', ') }}
              <template v-if="g.needed > g.required">
                ({{ g.needed }} partes, {{ g.required }} {{ g.required === 1 ? 'vaga' : 'vagas' }})
              </template>
            </li>
          </ul>
          <div
            class="row"
            style="gap:8px"
          >
            <button
              v-if="fixable.length"
              type="button"
              class="btn btn--white btn--sm"
              :disabled="busy"
              @click="fitSlots"
            >
              Uma vaga por parte
            </button>
            <NuxtLink
              :to="link(`/coordenacao/preparar/${data.service.localDate.slice(0, 7)}`)"
              class="link"
            >Abrir a escala</NuxtLink>
          </div>
        </div>

        <!-- Suas partes -->
        <div
          v-if="mine.length"
          class="script-reader-your-part"
          style="flex-direction:column;align-items:stretch"
        >
          <div>
            <p class="caps">
              Sua parte
            </p>
            <h2 class="script-reader-your-part__title">
              {{ mine.map((i) => i.title).join(', ') }}
            </h2>
            <p class="script-reader-your-part__meta">
              <span v-if="arrival">Chegue às {{ arrival }}</span>
              <span v-if="location">{{ location }}</span>
            </p>
            <p
              v-for="t in tasksHere.filter((x) => x.duty.instructions)"
              :key="t.assignmentId"
              class="small"
              style="margin-top:6px"
            >
              <strong>{{ t.duty.name }}:</strong> {{ t.duty.instructions }}
            </p>
          </div>
          <article
            v-for="i in mine"
            :key="i.id"
            class="card"
            style="border-radius:18px"
          >
            <p
              v-if="KIND[i.kind]"
              class="caps"
              style="font-size:11.5px"
            >
              {{ KIND[i.kind] }}
            </p>
            <h3 style="font-size:18px">
              {{ i.title }}
            </h3>
            <p
              v-if="i.reference"
              class="script-reader-block__reference"
            >
              {{ i.reference }}
            </p>
            <p
              v-if="i.songTitle"
              class="strong"
              style="margin-top:6px"
            >
              {{ i.songTitle }}
            </p>
            <LiturgyText
              v-if="hasText(i)"
              :paragraphs="i.paragraphs"
            />
          </article>
        </div>
        <p
          v-else-if="ready.myDuties.length"
          class="panel panel--soft"
        >
          Você está em {{ ready.myDuties.join(', ') }} neste culto, sem fala própria.
        </p>

        <!-- Sobre este domingo -->
        <section
          v-if="explanation"
          class="card liturgy-explain"
        >
          <p class="caps">
            Sobre este domingo
          </p>
          <h2 style="font-size:18px">
            {{ explanation.title }}
          </h2>
          <p>{{ explanation.summary }}</p>
          <p
            v-if="explanation.seasonMeaning"
            class="soft"
          >
            {{ explanation.seasonMeaning }}
          </p>
          <p
            v-if="explanation.colorSummary"
            class="soft"
          >
            {{ explanation.colorSummary }}
          </p>
          <p
            v-if="explanation.celebrationSummary"
            class="soft"
          >
            {{ explanation.celebrationSummary }}
          </p>
        </section>

        <!-- O culto inteiro -->
        <div
          class="row no-print"
          style="justify-content:space-between;align-items:baseline"
        >
          <h2 style="font-size:20px">
            O culto inteiro
          </h2>
          <button
            type="button"
            class="link"
            @click="printPage"
          >
            <Icon name="print" />Imprimir
          </button>
        </div>
        <ol
          class="stack-sm"
          style="list-style:none;margin:0;padding:0"
        >
          <li
            v-for="i in ready.items"
            :id="`parte-${i.id}`"
            :key="i.id"
            class="card script-reader-block"
            :class="{ 'script-reader-block--mine': ready.myItemIds.includes(i.id) }"
            style="border-radius:18px"
          >
            <div
              class="row"
              style="align-items:baseline"
            >
              <span
                v-if="KIND[i.kind]"
                class="caps"
                style="font-size:11.5px;min-width:60px"
              >{{ KIND[i.kind] }}</span>
              <h3
                class="grow"
                style="font-size:17px"
              >
                {{ i.title }}<span
                  v-if="i.reference"
                  class="soft"
                  style="font-weight:600"
                > · {{ i.reference }}</span>
              </h3>
              <span
                v-if="i.people.length"
                style="font-size:13.5px;font-weight:700;color:var(--accent-deep)"
              >{{ who(i) }}</span>
            </div>
            <p
              v-if="i.songTitle"
              class="soft"
              style="margin-top:4px"
            >
              {{ i.songTitle }}
            </p>
            <p
              v-if="i.kind === 'sermon' && i.preacher"
              class="soft"
              style="margin-top:4px"
            >
              {{ i.preacher }}
            </p>
            <template v-if="hasText(i)">
              <LiturgyText
                v-if="open.has(i.id)"
                :paragraphs="i.paragraphs"
              />
              <button
                type="button"
                class="link link--ink no-print"
                style="margin-top:6px;padding:4px 0"
                :aria-expanded="open.has(i.id)"
                @click="toggle(i.id)"
              >
                {{ open.has(i.id) ? 'Esconder o texto' : 'Ver o texto' }}
              </button>
            </template>
          </li>
        </ol>
        <p
          v-if="isCoordinator && ready.manualMatch"
          class="small soft no-print"
        >
          Culto do Liturgics escolhido à mão ({{ ready.liturgics.title }}).
          <button
            type="button"
            class="link"
            :disabled="busy"
            @click="chooseMatch(null)"
          >
            Voltar a escolher pela data e hora
          </button>
        </p>
      </template>
    </template>
  </section>
</template>
