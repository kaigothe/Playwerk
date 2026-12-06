import ssh2 from 'ssh2'

const { utils } = ssh2

type Options = { passphrase?: string; cipher?: string; rounds?: number }

/** ssh2's key generator now and then writes a key it cannot read back (about 1 in 300): try again. */
export function generateKey(
  _type: 'ed25519',
  options?: Options,
): { private: string; public: string } {
  for (let i = 0; i < 20; i++) {
    const pair = utils.generateKeyPairSync('ed25519', options as never) as unknown as {
      private: string
      public: string
    }
    if (!(utils.parseKey(pair.private, options?.passphrase) instanceof Error)) return pair
  }
  throw new Error('Could not generate a readable test key')
}
