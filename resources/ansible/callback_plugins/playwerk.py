# -*- coding: utf-8 -*-
# Callback plugin that reports an Ansible run to Playwerk as one JSON object per line (NDJSON).
#
# The format is defined in src/shared/bridge/events.ts. Change both together and raise
# PROTOCOL_VERSION for breaking changes. Needs only ansible-core, no collections.
#
# Used through ANSIBLE_CALLBACK_PLUGINS, ANSIBLE_STDOUT_CALLBACK=playwerk and, for ad-hoc
# commands, ANSIBLE_LOAD_CALLBACK_PLUGINS=1.

from __future__ import absolute_import, division, print_function

__metaclass__ = type

DOCUMENTATION = """
    name: playwerk
    type: stdout
    short_description: JSON events for Playwerk, one per line
    description:
      - Writes the progress of a run as newline-delimited JSON to stdout.
      - Results of tasks with C(no_log) are censored by Ansible before they are written.
"""

import json
import sys

from ansible.plugins.callback import CallbackBase

PROTOCOL_VERSION = 1


def _text(value):
    return None if value is None else str(value)


class CallbackModule(CallbackBase):
    CALLBACK_VERSION = 2.0
    CALLBACK_TYPE = "stdout"
    CALLBACK_NAME = "playwerk"

    def __init__(self):
        super(CallbackModule, self).__init__()
        self._task_id = None
        self._task_name = ""
        # Ansible has no task id that is the same in all callbacks, so tasks are numbered here.
        self._counter = 0

    # --- output ---------------------------------------------------------------------------

    def _emit(self, event_type, **fields):
        event = {"v": PROTOCOL_VERSION, "type": event_type}
        # Absent values are left out rather than written as null: the schema in events.ts
        # treats a missing field as "not known" and rejects null.
        event.update((key, value) for key, value in fields.items() if value is not None)
        sys.stdout.write(json.dumps(event, ensure_ascii=False, default=str) + "\n")
        sys.stdout.flush()

    def _result_dict(self, result):
        # _dump_results replaces the result of no_log tasks with a notice, so no secrets leak.
        dumped = self._dump_results(result._result, indent=None, sort_keys=False, serialize=True)
        try:
            data = json.loads(dumped)
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}

    def _item_label(self, result):
        item = result._result.get("_ansible_item_label", result._result.get("item"))
        if item is None or getattr(result._task, "no_log", False):
            return None
        return item if isinstance(item, str) else json.dumps(item, ensure_ascii=False, default=str)

    def _host_result(self, result, status, ignored=False):
        data = self._result_dict(result)
        msg = data.get("msg")
        if msg is None and status == "skipped":
            msg = data.get("skip_reason")
        self._emit(
            "host-result",
            taskId=self._task_id,
            task=self._task_name,
            host=result._host.get_name(),
            status=status,
            ignored=bool(ignored),
            msg=_text(msg),
            item=self._item_label(result),
            result=data,
        )

    # --- playbook structure ---------------------------------------------------------------

    def v2_playbook_on_start(self, playbook):
        self._emit("playbook-start", playbook=_text(getattr(playbook, "_file_name", None)))

    def v2_playbook_on_play_start(self, play):
        name = play.get_name().strip()
        hosts = getattr(play, "hosts", None)
        if isinstance(hosts, (list, tuple)):
            hosts = ",".join(str(host) for host in hosts)
        self._emit("play-start", play=name, hosts=_text(hosts))

    def _task_start(self, task, is_handler):
        self._counter += 1
        self._task_id = "t%d" % self._counter
        self._task_name = task.get_name().strip()
        role = getattr(task, "_role", None)
        path = None
        try:
            path = task.get_path()
        except Exception:
            pass
        self._emit(
            "task-start",
            taskId=self._task_id,
            task=self._task_name,
            action=_text(getattr(task, "action", None)),
            path=_text(path),
            role=_text(role.get_name()) if role is not None else None,
            isHandler=is_handler,
        )

    def v2_playbook_on_task_start(self, task, is_conditional):
        self._task_start(task, False)

    def v2_playbook_on_cleanup_task_start(self, task):
        self._task_start(task, True)

    def v2_playbook_on_handler_task_start(self, task):
        self._task_start(task, True)

    # --- results --------------------------------------------------------------------------

    def v2_runner_on_ok(self, result):
        self._host_result(result, "changed" if result.is_changed() else "ok")

    def v2_runner_on_failed(self, result, ignore_errors=False):
        self._host_result(result, "failed", ignored=ignore_errors)

    def v2_runner_on_skipped(self, result):
        self._host_result(result, "skipped")

    def v2_runner_on_unreachable(self, result):
        self._host_result(result, "unreachable")

    # Loops report every item; the task result that follows summarises them.
    def v2_runner_item_on_ok(self, result):
        self._host_result(result, "changed" if result.is_changed() else "ok")

    def v2_runner_item_on_failed(self, result):
        self._host_result(result, "failed")

    def v2_runner_item_on_skipped(self, result):
        self._host_result(result, "skipped")

    # --- diff -----------------------------------------------------------------------------

    def v2_on_file_diff(self, result):
        # Ansible does not produce diffs for no_log tasks; checked again because diffs can hold secrets.
        if getattr(result._task, "no_log", False):
            return
        diffs = result._result.get("diff")
        if not diffs:
            return
        if not isinstance(diffs, list):
            diffs = [diffs]

        entries = []
        for diff in diffs:
            if not isinstance(diff, dict):
                continue
            entry = {}
            for key, field in (
                ("before", "before"),
                ("after", "after"),
                ("before_header", "beforeHeader"),
                ("after_header", "afterHeader"),
                ("prepared", "prepared"),
            ):
                if diff.get(key) is not None:
                    entry[field] = _text(diff[key])
            if entry:
                entries.append(entry)
        if entries:
            self._emit(
                "diff",
                taskId=self._task_id,
                task=self._task_name,
                host=result._host.get_name(),
                diffs=entries,
            )

    # --- summary --------------------------------------------------------------------------

    def v2_playbook_on_stats(self, stats):
        hosts = {}
        for host in sorted(stats.processed.keys()):
            summary = stats.summarize(host)
            hosts[host] = {
                "ok": summary.get("ok", 0),
                "changed": summary.get("changed", 0),
                "failures": summary.get("failures", 0),
                "unreachable": summary.get("unreachable", 0),
                "skipped": summary.get("skipped", 0),
                "rescued": summary.get("rescued", 0),
                "ignored": summary.get("ignored", 0),
            }
        self._emit("stats", hosts=hosts)
