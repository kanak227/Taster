# Taster

**Taster runs npm code in a throwaway VM before it touches your laptop.** It plants fake credentials, watches what the code does, and gives a verdict from fixed rules. It is a reusable [Chainguard Check](https://www.chainguard.dev/docs/chainguard/checks/configuration) with an add-on for Claude Code.

| You want to | Taster answers |
| --- | --- |
| Update a package in your project | Is the new version clean, does it do anything new, and does your code still work? |
| Run a project someone else wrote | Does it, or any of its packages, behave maliciously? |

## Verdicts

| Verdict | Meaning | Check |
| --- | --- | --- |
| `clean` | Everything ran and nothing suspicious was found | Passes |
| `blocked` | It opened, moved or linked to a fake credentials file | Fails |
| `ask` | It contacted an unknown host, did something new, or changed your tests | Fails |
| `untested` | Something did not run or could not be watched. Never counted as a pass | Fails |
| `breaks` | A build, type check, test or start worked before the update and fails now | Fails |

`clean` does not mean safe. See [Limits](#limits). No AI model takes part in a verdict.

## Add the check to your repo

You need a public or private GitHub repo with a `package-lock.json`, connected to [Chainguard Checks](https://www.chainguard.dev/docs/chainguard/checks/github). Nothing has to be installed on your computer.

1. Copy the `taster` folder from this repo to the top of yours.
2. Add the check, in the layout your repo already uses. A repo can use only one of them.

   **One file.** If you have `.chainguard/ci.yaml`, or no Checks yet, put this in `.chainguard/ci.yaml`. If the file exists, add the four packages to its list and copy only the `taster` check.

   ```yaml
   version: 1
   environment:
     packages: [nodejs-22, npm, strace, git]
   checks:
     taster:
       timeout: 20m
       network:
         egress: [registry.npmjs.org]
       outputs:
         report: { path: out-taster }
       script: |
         mkdir -p /tmp/engine
         if git cat-file -e "$CHAINGUARD_BASE_REVISION:taster/run.mjs" 2>/dev/null; then
           git archive "$CHAINGUARD_BASE_REVISION" taster | tar -x -C /tmp/engine
         else
           cp -r taster /tmp/engine/
         fi
         node /tmp/engine/taster/run.mjs
   ```

   **A folder.** If you have a `.chainguard/ci/` folder, save the same text as `.chainguard/ci/taster.yaml`.

3. Commit both and merge them to your main branch.

From then on, a pull request that changes `package-lock.json` is tested. Any other pull request passes at once.

The check runs the engine from your main branch, so a pull request cannot change the code that judges it. Require review for changes to `.chainguard/` and `taster/`, because a pull request can still edit the config itself.

If your packages need build tools, such as `bcrypt` without a prebuilt file, add `build-base` and `python-3.13` to the package list.

## Use the command line

You need [Node.js](https://nodejs.org) 22 or later, [`gh`](https://cli.github.com) and [`chainctl`](https://edu.chainguard.dev/chainguard/chainctl-usage/how-to-install-chainctl/), both signed in.

```
git clone https://github.com/kanak227/Taster.git
cd Taster
npm link
```

| Command | What it does |
| --- | --- |
| `taster update <package>@<version>` | Opens a pull request with the update and waits for the verdict |
| `taster status` | Reads the verdict again after you push a fix |
| `taster init` | Creates the private lab repo that `clone` needs. Run it once |
| `taster clone <repo> [folder]` | Tests a public GitHub project, and hands it over only if it is `clean` |
| `taster approve` | Allows `npm ci` in a project of yours without a test. People only |
| `taster settings` | Prints the Claude Code settings for the guard |

If you belong to more than one Chainguard organization, set `TASTER_ORG` to its name.

## Use it with Claude Code

1. **Guard.** Run `taster settings` and merge the output into `.claude/settings.local.json` in a project, or into `~/.claude/settings.json` for every project. It stops Claude from running installs that Taster has not passed. It needs Claude Code 2.1.295 or later.
2. **Skill.** Copy `claude/skills/taster` to `.claude/skills/taster` in the project, or to `~/.claude/skills/taster`.

Then ask as usual, such as "update Express to version 5". Claude runs Taster, explains the verdict, and proposes a fix if your code breaks.

The guard blocks `npm ci` in every project without a receipt, including your existing ones. Run `taster approve` once in each project you trust.

## Allow something you have reviewed

Add an exception to `taster/allow.json` on your main branch. For `clone`, edit the same file in your lab repo.

```json
{
  "schema": 1,
  "exceptions": [
    { "package": "some-package", "behaviour": "host:github.com", "reason": "Downloads its prebuilt binary" }
  ]
}
```

An exception covers one behaviour of one package. Opening the fake SSH key or GitHub token can never be allowed.

## How it works

1. The packages are downloaded with install scripts turned off. Anything that does not come from the npm registry is refused.
2. Fake AWS, SSH and GitHub credentials are placed in a limited user's home folder.
3. Each package's install scripts run on their own, so a finding names the package. Then the project's build, tests and start run.
4. `strace` records the files, programs and hosts involved. The network allows only the npm registry.
5. Fixed rules turn the record into a verdict and a report.

For an update, the current version runs twice and the new one once. Only what the new version does, and neither earlier run did, counts as new.

## False alarms

On December 31, 2026, Taster ran on the newest versions of 30 popular packages, and on 10 updates between real versions. The list in `popular/list.json` was fixed before the first run, and no rule was changed to improve these numbers. One rule has changed since, for projects with a build, which none of these have.

| Test | `clean` | `ask` | `blocked` |
| --- | --- | --- | --- |
| 30 packages, such as `esbuild`, `sharp`, `bcrypt` and `next` | 28 | 2 | 0 |
| 10 updates, such as Express 4 to 5 and `zod` 3 to 4 | 10 | 0 | 0 |

Both `ask` results name something that really happened: `puppeteer` downloads a browser from `storage.googleapis.com`, and `canvas` downloads a prebuilt file from `github.com`. The raw traces show that every test opened the package's files, and that all 7 install scripts meant for Linux ran.

**What this does not show:** each project only installed and imported one package, with the engine's exceptions list empty. It says nothing about malware that Taster misses.

**Full apps are harder.** `taster clone` also ran on four real web and mobile apps. None was `blocked`, but only one was `clean`:

| App | Verdict | Why |
| --- | --- | --- |
| Expo app | `ask` | Expo contacted `api.expo.dev` and `cdp.expo.dev` |
| Next.js app | `ask` | Next.js contacted `telemetry.nextjs.org`. The build also needs a database address |
| React app | `clean` | It was `untested` at first, because `leaflet` and two other packages work only in a browser. The import rule was then changed, and they are now listed as notes |
| Express app | `untested` | One package comes from a git address, not the npm registry |

Expect to review a new app once and add exceptions for what you accept.

To repeat it, run `chainctl checks run . --check popular-table --watch`.

## Limits

- Malware that waits, detects the VM or needs a special trigger can pass.
- Taster sees files, programs and hosts. It cannot tell when code reads secrets from environment variables.
- The npm registry stays reachable during a test, so sending data there would not be noticed.
- A finding names the package whose install script was running. One package can change another on disk, so treat the name as a strong hint, not proof.
- "Still works" is only as good as your build, type check and tests.
- Projects that need a database or a `.env` file to start usually give `untested`.
- A project with no `start` script has its packages imported in Node. One that works only in a browser gives `untested`, or a note if the project's build passes. Its browser code is never run.
- An update runs the project three times within 20 minutes, so very large projects may run out of time.
- The guard sees only commands that Claude runs. It cannot see installs hidden inside scripts, such as `bash setup.sh`.
- Not supported yet: pnpm, yarn, bun, workspaces, `npm-shrinkwrap.json`, and projects in a subfolder.

## Planted problems

Every package in `fixtures/` is fake, harmless and never published. The "thief" packages open a fake credentials file and close it without reading it. Their checks pass when Taster gives the verdict they are meant to get, such as `blocked`. The demo app, [taster-demo](https://github.com/kanak227/taster-demo), deliberately uses features that Express 5 removed.

## Develop

`npm test` runs the unit tests on any system. `fixtures/` runs in the VM on every pull request. See [AGENTS.md](AGENTS.md) for the rules that contributors and coding agents follow.

## Licence

[MIT](LICENSE)
