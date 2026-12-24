import { useEffect, useState } from "react";
import type {
  PluginRequirement,
  ProbeResult,
  SerialDevice,
  ServiceCatalogItem,
  SetupSource,
} from "../../types";
import { getSerialDevices } from "../../api";
import { ApiError } from "../../api/client";
import { probeService } from "../../api/connections";
import { initialValues, inputProblem, withDevice, type InputValues } from "../../lib/service-form";
import { useMounted } from "../../lib/useMounted";
import type { KeptData } from "../../store/useServices";
import {
  externalFields,
  resolveNeeds,
  setupSources,
  toInstall,
  type House,
  type Need,
  type NeedChoice,
} from "./needs";

const DEVICES_POLL_MS = 3_000;

/** The USB dongles, read while the page asks for one: it may be plugged in meanwhile. */
export function useSerialDevices(active: boolean): SerialDevice[] | null {
  const [devices, setDevices] = useState<SerialDevice[] | null>(null);
  useEffect(() => {
    if (!active) return;
    let stop = false;
    const read = () =>
      void getSerialDevices()
        .then((list) => !stop && setDevices(list))
        .catch(() => {});
    read();
    const timer = setInterval(read, DEVICES_POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [active]);
  return devices;
}

export interface NeedsForm {
  needs: Need[];
  /** The services this form installs. */
  fresh: ServiceCatalogItem[];
  devices: SerialDevice[] | null;
  tried: boolean;
  kept: Record<string, KeptData[]>;
  keptChoice: Record<string, string>;
  /** An address that did not answer: saved only if the admin insists. */
  doubt: { capability: string; result: ProbeResult } | null;
  answersOf: (service: ServiceCatalogItem) => InputValues;
  choose: (capability: string, choice: NeedChoice) => void;
  answer: (serviceId: string, values: InputValues) => void;
  decideKept: (serviceId: string, choice: string) => void;
  /** Whether it can be sent: shows what is missing, and tries the addresses typed.
   *  Never once the form was closed. */
  check: (insist: boolean) => Promise<boolean>;
  /** Data kept from an earlier install: the form asks about it. False for any other refusal. */
  takeRefusal: (err: unknown) => boolean;
  sources: () => Record<string, SetupSource>;
}

/** The part of a form that says where an integration takes its services from. */
export function useNeedsForm(
  requires: PluginRequirement[],
  house: House,
  options: {
    push: boolean;
    initial?: Record<string, NeedChoice>;
    /** Of a form sent before: service → what was answered for it. */
    answers?: Record<string, InputValues>;
    kept?: Record<string, string>;
  },
): NeedsForm {
  const [chosen, setChosen] = useState<Record<string, NeedChoice>>(options.initial ?? {});
  const [answers, setAnswers] = useState<Record<string, InputValues>>(options.answers ?? {});
  const [kept, setKept] = useState<Record<string, KeptData[]>>({});
  const [keptChoice, setKeptChoice] = useState<Record<string, string>>(options.kept ?? {});
  const [tried, setTried] = useState(false);
  const [doubt, setDoubt] = useState<NeedsForm["doubt"]>(null);
  const mounted = useMounted();

  const needs = resolveNeeds(requires, chosen, house);
  const fresh = toInstall(needs, house.services);
  const devices = useSerialDevices(
    fresh.some((s) => s.manifest.inputs.some((i) => i.type === "serial")),
  );

  // One free dongle: that one, without a question.
  const answersOf = (service: ServiceCatalogItem): InputValues => {
    const { inputs } = service.manifest;
    const start = initialValues(service.id, inputs, {}, house.instances);
    if (answers[service.id]) return { ...start, ...answers[service.id] };
    const free = devices?.filter((d) => d.usedBy === null) ?? [];
    const serial = inputs.find((i) => i.type === "serial");
    if (!serial || free.length !== 1) return start;
    return withDevice(inputs, { ...start, [serial.key]: free[0].path }, free[0]);
  };

  const typed = needs.flatMap(({ capability, choice }) =>
    choice.kind === "external" && !choice.key ? [{ capability, values: choice.values }] : [],
  );
  const complete =
    fresh.every((s) =>
      s.manifest.inputs.every((i) => inputProblem(i, answersOf(s)[i.key]) === null),
    ) &&
    typed.every(({ capability, values }) =>
      externalFields(capability, requires, house).every(
        (f) => !f.required || values[f.key]?.trim(),
      ),
    ) &&
    fresh.every((s) => !kept[s.id] || keptChoice[s.id]);

  return {
    needs,
    fresh,
    devices,
    tried,
    kept,
    keptChoice,
    doubt,
    answersOf,
    choose: (capability, choice) => {
      setDoubt(null);
      setChosen((all) => ({ ...all, [capability]: choice }));
    },
    answer: (serviceId, values) => setAnswers((all) => ({ ...all, [serviceId]: values })),
    decideKept: (serviceId, choice) => setKeptChoice((all) => ({ ...all, [serviceId]: choice })),
    check: async (insist) => {
      setTried(true);
      setDoubt(null);
      if (!complete) return false;
      // What is sent is what was shown: a second try must not find another
      // answer, when the house has changed meanwhile.
      setChosen(Object.fromEntries(needs.map((n) => [n.capability, n.choice])));
      setAnswers((all) => ({
        ...all,
        ...Object.fromEntries(fresh.map((s) => [s.id, answersOf(s)])),
      }));
      if (insist) return true;
      for (const { capability, values } of typed) {
        if (!house.capabilities[capability]?.probe) continue;
        // A probe that cannot be asked proves nothing against the address.
        const result = await probeService({ capability, values }).catch(() => "ok" as const);
        if (!mounted.current) return false;
        if (result !== "ok") {
          setDoubt({ capability, result });
          return false;
        }
      }
      return true;
    },
    takeRefusal: (err) => {
      const found = err instanceof ApiError && err.body.code === "kept_data" && err.body.kept;
      if (!found) return false;
      setKept(found as Record<string, KeptData[]>);
      setTried(false);
      return true;
    },
    sources: () =>
      setupSources(needs, house, {
        answers: Object.fromEntries(fresh.map((s) => [s.id, answersOf(s)])),
        kept: keptChoice,
        push: options.push,
      }),
  };
}
