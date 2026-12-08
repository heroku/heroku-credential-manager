import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function homeEnvironment(home) {
  const {root} = path.parse(home)

  if (process.platform === 'win32') {
    return {
      HOME: home,
      HOMEDRIVE: root.slice(0, 2),
      HOMEPATH: home.slice(2) || path.sep,
      USERPROFILE: home,
    }
  }

  return {
    HOME: home,
    HOMEDRIVE: root,
    HOMEPATH: home.slice(root.length),
    USERPROFILE: home,
  }
}

const arguments_ = process.argv.slice(2)
// `--watch` runs vitest's interactive watch mode instead of a single run, and
// `--forbid-only` fails the run on a stray `.only`. Everything else (e.g.
// `--coverage`, or a file filter) passes straight through to vitest.
const watchMode = arguments_.includes('--watch')
const forbidOnly = arguments_.includes('--forbid-only')
const forwardedArguments = arguments_.filter(argument => argument !== '--forbid-only' && argument !== '--watch')
if (process.env.COVERAGE === '1' && !forwardedArguments.includes('--coverage')) forwardedArguments.push('--coverage')
if (process.env.npm_config_file) forwardedArguments.push(process.env.npm_config_file)

const vitest = path.join(packageRoot, 'node_modules', 'vitest', 'vitest.mjs')

// Run vitest in a throwaway HOME so tests never touch the real user's credential
// store. Returns the child's exit code.
function run() {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'heroku-credential-manager-unit-'))
  const isolatedHome = path.join(temporaryRoot, 'home')

  try {
    fs.mkdirSync(isolatedHome)

    const result = spawnSync(process.execPath, [
      vitest,
      ...(watchMode ? [] : ['run']),
      ...(forbidOnly ? ['--allowOnly=false'] : ['--allowOnly']),
      ...forwardedArguments,
    ], {
      cwd: packageRoot,
      env: {
        ...process.env,
        ...homeEnvironment(isolatedHome),
      },
      stdio: 'inherit',
    })

    if (result.error) throw result.error
    if (result.signal) {
      console.error(`Unit tests terminated by ${result.signal}.`)
      return 1
    }

    return result.status ?? 1
  } finally {
    fs.rmSync(temporaryRoot, {force: true, recursive: true})
  }
}

process.exitCode = run()
