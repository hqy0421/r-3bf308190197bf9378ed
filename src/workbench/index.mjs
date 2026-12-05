import { mountTranslation } from "../catalog/translation-view.mjs";
import { mountGuide } from "../site/guide-view.mjs";
import { mountSurvey } from "../survey/view.mjs";
import { mountAudition } from "../walk/audition-view.mjs";
import { mountNotebook } from "../walk/notebook-view.mjs";

export function mountWorkbench(element, area, getContext) {
  const notebook = mountNotebook(area, getContext);
  const tools = [
    notebook,
    mountGuide(area, getContext),
    mountSurvey(area, getContext),
    mountTranslation(area, getContext),
    mountAudition(getContext),
  ];
  element.append(...tools.map(tool => tool.element));
  return {
    refresh() {
      for (const tool of tools) tool.refresh();
    },
    updateWalk() {
      notebook.refreshSources();
    },
  };
}
