import { CloudinaryService } from '../services/cloudinary.service'

/**
 * Apaga no Cloudinary as imagens que o usuário tinha (foto e banner), exceto
 * as que alguma conta ainda usa. A comparação é pelo identificador do arquivo,
 * porque o mesmo arquivo pode aparecer em URLs diferentes. Melhor esforço:
 * nunca lança, só avisa no log.
 */
export async function destroyOwnedImages(
  urls: (string | null | undefined)[],
  findImageUrlsInUse: (publicIds: string[]) => Promise<string[]>,
  onError: (error: unknown) => void
): Promise<void> {
  if (!CloudinaryService.isConfigured()) return

  try {
    const candidates = publicIdsOf(urls)
    if (candidates.length === 0) return

    const stored = await findImageUrlsInUse(candidates)

    for (const publicId of candidates) {
      if (stored.some(url => holds(url, publicId))) continue
      try {
        await CloudinaryService.destroy(publicId)
      } catch (error) {
        onError(error)
      }
    }
  } catch (error) {
    onError(error)
  }
}

/**
 * Mais frouxo que `publicIdFromUrl` de propósito: uma linha antiga, sem versão
 * na URL, também conta como uso. O que vem depois do identificador só pode ser
 * a extensão ou o fim, para `images/older` não contar como `images/old`.
 */
function holds(url: string, publicId: string): boolean {
  const start = url.indexOf(publicId)
  if (start < 0) return false
  return /^($|[.?#])/.test(url.slice(start + publicId.length))
}

function publicIdsOf(urls: (string | null | undefined)[]): string[] {
  const ids = urls.map(url =>
    url ? CloudinaryService.publicIdFromUrl(url) : null
  )
  return [...new Set(ids.filter((id): id is string => !!id))]
}
