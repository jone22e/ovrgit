import './capture.css'
import { watchEffect } from 'vue'
import { setupInterfaceLanguage, t } from './i18n'

const image = document.querySelector<HTMLImageElement>('#image')!
const close = document.querySelector<HTMLButtonElement>('#close')!
window.ovseer.onCaptureImage((dataUrl) => { image.src = dataUrl })
image.addEventListener('dragstart', (event) => {
  event.preventDefault()
  window.ovseer.captureDrag()
})
close.addEventListener('click', () => window.ovseer.captureClose())
void setupInterfaceLanguage().then(() => {
  watchEffect(() => {
    document.title = image.alt = t('Captura de tela')
    image.title = t('Arraste para uma conversa')
    close.title = t('Fechar')
    close.setAttribute('aria-label', close.title)
  })
})
