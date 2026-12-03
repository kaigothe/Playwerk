import { describe, expect, it } from 'vitest'
import { isOnWindowsDrive, windowsToWsl, wslToWindows, WslPathError } from './wsl-paths'

describe('windowsToWsl', () => {
  it.each([
    ['C:\\Users\\kai\\projekt', '/mnt/c/Users/kai/projekt'],
    ['c:/Users/kai/projekt', '/mnt/c/Users/kai/projekt'],
    ['D:\\', '/mnt/d'],
    ['D:', '/mnt/d'],
    ['C:\\Users\\kai\\mein Projekt\\ä ö.yml', '/mnt/c/Users/kai/mein Projekt/ä ö.yml'],
    ['C:\\a\\\\b\\.\\c', '/mnt/c/a/b/c'],
  ])('%s → %s', (windows, linux) => {
    expect(windowsToWsl(windows, 'Ubuntu')).toBe(linux)
  })

  it('takes a path inside the distribution, for either UNC form and any letter case', () => {
    expect(windowsToWsl('\\\\wsl.localhost\\Ubuntu\\home\\kai\\p', 'Ubuntu')).toBe('/home/kai/p')
    expect(windowsToWsl('\\\\wsl$\\ubuntu\\home\\kai', 'Ubuntu')).toBe('/home/kai')
    expect(windowsToWsl('\\\\wsl.localhost\\Ubuntu', 'Ubuntu')).toBe('/')
  })

  it('refuses a path in another distribution, and paths that are neither Windows nor WSL', () => {
    expect(() => windowsToWsl('\\\\wsl.localhost\\Debian\\home\\kai', 'Ubuntu')).toThrow(/Debian/)
    expect(() => windowsToWsl('\\\\server\\share\\x', 'Ubuntu')).toThrow(WslPathError)
    expect(() => windowsToWsl('relative\\path', 'Ubuntu')).toThrow(WslPathError)
    expect(() => windowsToWsl('', 'Ubuntu')).toThrow(WslPathError)
  })

  it('leaves a Linux path as it is, and honours another mount root', () => {
    expect(windowsToWsl('/home/kai/p', 'Ubuntu')).toBe('/home/kai/p')
    expect(windowsToWsl('C:\\x', 'Ubuntu', '/')).toBe('/c/x')
  })
})

describe('wslToWindows', () => {
  it.each([
    ['/mnt/c/Users/kai/projekt', 'C:\\Users\\kai\\projekt'],
    ['/mnt/d', 'D:\\'],
    ['/home/kai/p', '\\\\wsl.localhost\\Ubuntu\\home\\kai\\p'],
    ['/', '\\\\wsl.localhost\\Ubuntu'],
  ])('%s → %s', (linux, windows) => {
    expect(wslToWindows(linux, 'Ubuntu')).toBe(windows)
  })

  it('is the way back from windowsToWsl', () => {
    for (const windows of [
      'C:\\Users\\kai\\p',
      'D:\\data',
      '\\\\wsl.localhost\\Ubuntu\\home\\kai\\p',
    ]) {
      expect(wslToWindows(windowsToWsl(windows, 'Ubuntu'), 'Ubuntu')).toBe(windows)
    }
  })

  it('refuses a path that is not a Linux path', () => {
    expect(() => wslToWindows('home/kai', 'Ubuntu')).toThrow(WslPathError)
  })
})

describe('isOnWindowsDrive', () => {
  it('tells the slow file system from the distribution’s own', () => {
    expect(isOnWindowsDrive('/mnt/c/Users/kai')).toBe(true)
    expect(isOnWindowsDrive('/mnt/d')).toBe(true)
    expect(isOnWindowsDrive('/home/kai')).toBe(false)
    expect(isOnWindowsDrive('/mnt/wsl/x')).toBe(false)
  })
})
