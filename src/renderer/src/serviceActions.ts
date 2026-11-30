import type { OvseerApi, Service } from '../../shared/types'

type ServiceApi = Pick<OvseerApi, 'servicesStates' | 'serviceStop' | 'serviceStart'>

/** Captura os ligados antes de começar e aguarda cada processo encerrar antes de iniciá-lo de novo. */
export async function restartRunningServices(api: ServiceApi, services: Service[]): Promise<string[]> {
  const states = await api.servicesStates()
  const active = services.filter((s) => states.some((st) => st.id === s.id && st.status === 'running'))
  const failed: string[] = []
  for (const service of active) {
    try {
      await api.serviceStop(service.id)
      const deadline = Date.now() + 5000
      while ((await api.servicesStates()).some((s) => s.id === service.id && s.status === 'running')) {
        if (Date.now() >= deadline) throw new Error('O serviço não encerrou.')
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      await api.serviceStart(service.id)
    } catch {
      failed.push(service.name)
    }
  }
  return failed
}
