import { ClientError } from '../errors/client-error'
import { AuthRepository } from '../repositories/auth.repository'
import {
  appSettingsReader,
  type AppSettingsReader
} from '../services/app-settings-reader'

export const UNVERIFIED_IMPORT_MESSAGE =
  'Confirme seu e-mail para importar jogos.'

/**
 * Com `requireVerifiedEmail` ligada, quem não verificou o e-mail não inicia importação (403). Desligada, o
 * usuário nem é consultado. Vale só para o pedido de importar: login, conexão de lojas, consulta de status,
 * reenvio da verificação e o "Repetir" do painel ficam de fora. Um erro do banco sobe para quem chamou.
 */
export class ImportEmailGate {
  constructor(
    private settings: Pick<AppSettingsReader, 'get'> = appSettingsReader(),
    private users: Pick<AuthRepository, 'findById'> = new AuthRepository()
  ) {}

  async assert(userId: string): Promise<void> {
    if (!(await this.settings.get('requireVerifiedEmail'))) return
    const user = await this.users.findById(userId)
    if (!user?.emailVerifiedAt) {
      throw new ClientError(UNVERIFIED_IMPORT_MESSAGE, 403)
    }
  }
}

let shared: ImportEmailGate | undefined

export function defaultImportEmailGate(): ImportEmailGate {
  shared ??= new ImportEmailGate()
  return shared
}
