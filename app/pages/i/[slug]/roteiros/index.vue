<script setup lang="ts">
// "Liturgia do culto": abre a liturgia do próximo culto.
useHead({ title: 'Liturgia do culto' })
const route = useRoute()
const { capi, link } = useChurch()
const { data } = await useAsyncData(`liturgy-next-${route.params.slug}`, () => capi<{ serviceId: string | null }>('/liturgics/next'))
if (data.value?.serviceId) await navigateTo(link(`/roteiros/${data.value.serviceId}`), { replace: true })
</script>

<template>
  <section class="stack-lg">
    <div>
      <p class="eyebrow">
        Liturgia do culto
      </p>
      <h1 class="h1--sm">
        Nenhum culto marcado por enquanto
      </h1>
    </div>
    <div class="card--dashed">
      <p
        class="strong"
        style="font-size:18px"
      >
        A liturgia do próximo culto aparece aqui
      </p>
      <p
        class="soft"
        style="margin:6px auto 0;max-width:400px"
      >
        O texto de cada parte, quem faz o quê e o sentido do domingo.
      </p>
    </div>
  </section>
</template>
