## Never run blind

Before a playbook runs on a real server there are three safeguards. This tour shows them on the example project – they apply to production just the same.

## 1. Check mode

In the Run area start with **check mode** first: Ansible reports what it would change and changes nothing. With the diff display you also see how files would change.

## 2. Narrow the target

Pick a single target (a host or a group) in the header instead of "all". First a test server, then one, then all.

## 3. Record the changes

In the Git area, make a commit before the run. If something goes wrong you know exactly what changed and can go back.

## Only then: run

Only when check mode shows clean results, the target is small and everything is recorded do you start the real run.
