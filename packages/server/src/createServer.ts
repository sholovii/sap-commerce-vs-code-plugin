import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  beansXmlPath,
  discoverTests,
  formatImpex,
  fxsCompletionAt,
  fxsTargetAt,
  impexCompletionAt,
  impexTargetAt,
  isProcessDefinition,
  itemsXmlPath,
  isInside,
  normalizeDrive,
  parseBackofficeConfig,
  parseFlexibleSearch,
  parseImpex,
  parseProcessXml,
  readText,
  parseSpringXml,
  rowToFlexibleSearch,
  type BackofficeFile,
  type FxsDocument,
  type ImpexDocument,
  type ProcessDefinition,
  type SpringBean,
} from '@vscode-hybris/core';
import {
  CodeActionKind,
  DocumentHighlightRequest,
  DocumentLinkRequest,
  FoldingRangeRequest,
  RenameRequest,
  DocumentFormattingRequest,
  DocumentSymbolRequest,
  DocumentRangeFormattingRequest,
  FileChangeType,
  TextDocuments,
  TextDocumentSyncKind,
  type Connection,
  type Diagnostic,
  type InitializeResult,
  type Position,
  type TextDocumentPositionParams,
} from 'vscode-languageserver';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { backofficeCompletions, backofficeDefinition, backofficeDiagnosticsByFile, backofficeHover } from './features/backoffice';
import { springDiagnosticsByFile } from './features/springChecks';
import { impexFolding, impexHighlights, processHighlights, propertiesLinks, springHighlights, springLinks } from './features/documentFeatures';
import { quickFixes } from './features/quickFixes';
import { prepareRename, rename, type RenameSubject } from './features/rename';
import { beansCodeLenses, beansDefinition, beansHover, beansReferences, beansTargetAt } from './features/beansXml';
import {
  configFileKind,
  diagnosticsByFile,
  extensionCompletions,
  extensionDefinition,
  extensionHover,
  extensionTargetAt,
} from './features/extensionConfig';
import { fxsCompletions, fxsDefinition, fxsDiagnostics, fxsFormatting, fxsHover, fxsReferences, placeIn } from './features/flexibleSearch';
import {
  impexCompletions,
  impexDefinition,
  impexDiagnostics,
  impexHover,
  impexReferences,
  impexUsagesOfAttribute,
  impexUsagesOfType,
} from './features/impex';
import { beansDiagnosticsByFile, itemsDiagnosticsByFile } from './features/itemsChecks';
import { backofficeOutline, beansOutline, extensionConfigOutline, impexOutline, isSpringXml, itemsOutline, processOutline, springOutline } from './features/outline';
import { itemsCodeLenses, itemsDefinition, itemsHover, itemsReferences, itemsTargetAt } from './features/itemsXml';
import { javaBeanAt, javaCodeLenses, javaDefinition, javaHover, javaHoverLinks } from './features/java';
import {
  JavaQueryCache,
  javaQueryCompletions,
  javaQueryDefinition,
  javaQueryDiagnostics,
  javaQueryHover,
  javaQueryReferences,
  type JavaQueryHere,
} from './features/javaQueries';
import {
  processBeanAt,
  processCompletions,
  processDefinition,
  processDiagnostics,
  processHover,
  processReferences,
  processUsagesOfBean,
  type ProcessHere,
} from './features/processXml';
import { springCompletions, springDefinition, springHover, springReferences, springTargetAt } from './features/springXml';
import { beanList, beanSymbols, typeList, typeSymbols } from './features/symbols';
import { jarFileOf, jdtClassName, toUri } from './lsp';
import {
  COMPILED_BEAN_CLASS_METHOD,
  EXTENSIONS_METHOD,
  IMPEX_ROW_QUERY_METHOD,
  JAVA_HOVER_LINKS_METHOD,
  PROJECTS_CHANGED_NOTIFICATION,
  SERVER_INFO_METHOD,
  XML_LANGUAGES,
  SERVER_NAME,
  TESTS_METHOD,
  TYPES_METHOD,
  type ExtensionListEntry,
  type ImpexRowQuery,
  type InitializationOptions,
  type ServerInfo,
  type TestListEntry,
  type TypeListEntry,
} from './protocol';
import { CheckSettings, impexFormatOptions, type CheckData } from './checkSettings';
import { projectCheckFiles } from './projectChecks';
import { createServerInfo, readInitializationOptions, summarizeProject } from './serverInfo';
import { isExtensionConfigFile, Workspace, type JavaChange, type LoadStats, type ProjectState } from './workspace';

export interface ServerOptions {
  /** The extension version: shown in serverInfo, and part of the cache key. */
  version: string;
}

export interface HybrisServer {
  /** Stops the timers and waits for the background work (for tests; the process just ends otherwise). */
  dispose(): Promise<void>;
}

/** Registers every handler on the connection, holds the state behind them, and starts listening. */
export function createServer(connection: Connection, { version }: ServerOptions): HybrisServer {
  const documents = new TextDocuments(TextDocument);
  let options: InitializationOptions = { layouts: [] };
  let workspace: Workspace | undefined;
  let markReady: () => void = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  const publishedDiagnostics = new Set<string>();
  const checks = new CheckSettings();
  let impexFormat = impexFormatOptions(undefined);
  // What dispose() stops and waits for; nothing is scheduled once it has been called.
  let disposed = false;
  let warmUp: ReturnType<typeof setTimeout> | undefined;
  const background = new Set<Promise<void>>();

  function inBackground(task: Promise<void>): void {
    background.add(task);
    void task.finally(() => background.delete(task));
  }

  connection.onInitialize((params): InitializeResult => {
    options = readInitializationOptions(params.initializationOptions);
    checks.update({ hybris: { checks: options.checks } });
    impexFormat = impexFormatOptions(options.impexFormat);
    return {
      capabilities: {
        textDocumentSync: TextDocumentSyncKind.Incremental,
        definitionProvider: true,
        referencesProvider: true,
        hoverProvider: true,
        workspaceSymbolProvider: true,
        codeLensProvider: {},
        codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix] },
        // " for XML attribute values; the others for ImpEx headers, modifiers and macros, and
        // FlexibleSearch braces, aliases and languages.
        completionProvider: { triggerCharacters: ['"', '$', ';', '[', '(', ',', '=', '{', '.', ':'] },
      },
      serverInfo: { name: SERVER_NAME, version },
    };
  });

  connection.onInitialized(() => {
    // Formatting only for our languages: registered statically it would compete with the XML and Java formatters.
    const selector = { documentSelector: [{ language: 'impex' }, { language: 'flexiblesearch' }, { language: 'polyglotquery' }] };
    void connection.client.register(DocumentFormattingRequest.type, selector);
    void connection.client.register(DocumentRangeFormattingRequest.type, selector);
    // Outlines of ImpEx, and of the XML files we name things better in than the generic XML outline
    // (for other XML files the handler answers nothing).
    const xml = XML_LANGUAGES.map((language) => ({ language }));
    void connection.client.register(DocumentSymbolRequest.type, { documentSelector: [...xml, { language: 'impex' }] });
    // Folding of ImpEx (XML and Java fold by their own extensions); highlights of names in our
    // files; links on the files Spring XML and properties name.
    void connection.client.register(FoldingRangeRequest.type, { documentSelector: [{ language: 'impex' }] });
    void connection.client.register(DocumentHighlightRequest.type, { documentSelector: [{ language: 'impex' }, ...xml] });
    void connection.client.register(DocumentLinkRequest.type, { documentSelector: [...xml, { language: 'properties' }] });
    // Rename of ImpEx macros and process nodes (not Java: Red Hat Java renames there).
    void connection.client.register(RenameRequest.type, { documentSelector: [{ language: 'impex' }, ...xml], prepareProvider: true });
    workspace = new Workspace(options.layouts, options.storageDir, version, openText);
    for (const project of workspace.projects) logProject(project, project.load());
    for (const project of workspace.projects) inBackground(readCompiledInBackground(project));
    publishDiagnostics();
    markReady();
    validateOpenScripts();
    // Reading the ImpEx files of a large project takes a few seconds; do it before anyone asks,
    // a few files at a time so requests are answered in between.
    warmUp = setTimeout(() => {
      inBackground(
        (async () => {
          for (const project of workspace?.projects ?? []) {
            await project.impex.warmInBackground(project.types);
            connection.console.info(`${project.layout.hybrisDir}: ${project.impex.impexFiles().length} ImpEx files indexed in ${project.impex.lastRefreshMs} ms`);
          }
          inBackground(checkProject());
        })(),
      );
    }, 3000);
  });

  // --- Requests -----------------------------------------------------------------------

  /** What kind of file a document is to us. */
  type FileKind = 'items' | 'beans' | 'spring' | 'backoffice' | 'process' | 'localextensions' | 'extensioninfo' | 'java' | ScriptKind;

  function kindOf(project: ProjectState, file: string, text: string): FileKind | undefined {
    if (project.isItemsFile(file)) return 'items';
    if (file.endsWith('-backoffice-config.xml')) return 'backoffice';
    if (project.isBeansFile(file)) return 'beans';
    if (project.isSpringFile(file)) return 'spring';
    if (file.endsWith('.java')) return 'java';
    // Business process files have no fixed name: the root element tells.
    if (file.endsWith('.xml') && isProcessDefinition(text)) return 'process';
    return configFileKind(file);
  }

  connection.onDefinition(async ({ textDocument, position }) => {
    const at = await locate(textDocument.uri, position);
    if (!at) return null;
    switch (at.kind) {
      case 'items': {
        const target = itemsTargetAt(at.text, at.offset);
        return target ? itemsDefinition(at.project, target, at.file, at.range(target)) : null;
      }
      case 'beans': {
        const target = beansTargetAt(at.text, at.offset);
        return target ? beansDefinition(at.project, target, at.file, at.range(target)) : null;
      }
      case 'spring': {
        const target = springTargetAt(at.text, at.offset, at.project.java);
        if (!target) return null;
        const loose = at.project.isLooseSpringFile(at.file) ? parseSpringXml(at.text, at.file, '') : undefined;
        return springDefinition(at.project, target, at.file, at.range(target), loose);
      }
      case 'java': {
        const inQuery = javaQueryDefinition(javaHere(at));
        return inQuery?.length ? inQuery : javaDefinition(at.project, at.file, at.text, position);
      }
      case 'impex': {
        const doc = impexDocument(at.uri, at.text);
        const target = impexTargetAt(doc, at.project.types, at.offset);
        return target ? impexDefinition(at.project, doc, target, at.uri) : null;
      }
      case 'flexibleSearch':
      case 'polyglot': {
        const doc = fxsDocument(at.uri, at.text);
        const target = fxsTargetAt(doc, at.project.types, at.offset);
        return target ? fxsDefinition(at.project, target, placeIn(doc, at.uri)) : null;
      }
      case 'backoffice':
        return backofficeDefinition(at.project, backofficeDocument(at.uri, at.text, at.file), at.text, at.offset);
      case 'process':
        return processDefinition(processHere(at));
      case 'localextensions':
      case 'extensioninfo': {
        const target = extensionTargetAt(at.text, at.offset, at.kind);
        return target ? extensionDefinition(at.project.model, target, at.file) : null;
      }
    }
  });

  connection.onReferences(async ({ textDocument, position, context }) => {
    const at = await locate(textDocument.uri, position);
    if (!at) return null;
    if (at.kind === 'items') {
      const target = itemsTargetAt(at.text, at.offset);
      if (!target) return null;
      const inImpex =
        target.kind === 'type'
          ? impexUsagesOfType(at.project, target.code)
          : target.kind === 'attribute'
            ? impexUsagesOfAttribute(at.project, target.owner, target.qualifier)
            : [];
      return [...itemsReferences(at.project.types, target, context.includeDeclaration), ...inImpex];
    }
    if (at.kind === 'impex') {
      const doc = impexDocument(at.uri, at.text);
      const target = impexTargetAt(doc, at.project.types, at.offset);
      return target ? impexReferences(at.project, doc, target, at.uri, context.includeDeclaration) : null;
    }
    if (at.kind === 'flexibleSearch' || at.kind === 'polyglot') {
      const doc = fxsDocument(at.uri, at.text);
      const target = fxsTargetAt(doc, at.project.types, at.offset);
      return target ? fxsReferences(at.project, doc, target, placeIn(doc, at.uri), context.includeDeclaration) : null;
    }
    if (at.kind === 'beans') {
      const target = beansTargetAt(at.text, at.offset);
      return target ? beansReferences(at.project.beans, target, context.includeDeclaration) : null;
    }
    if (at.kind === 'java') return javaQueryReferences(javaHere(at), context.includeDeclaration) ?? null;
    if (at.kind === 'process') return processReferences(processHere(at), context.includeDeclaration);
    if (at.kind === 'spring') {
      const target = springTargetAt(at.text, at.offset, at.project.java);
      if (!target) return null;
      // Business processes run beans by name too.
      const inProcesses = target.kind === 'reference' || target.kind === 'definition' ? processUsagesOfBean(at.project, target.name) : [];
      return [...springReferences(at.project.spring, target, context.includeDeclaration), ...inProcesses];
    }
    return null;
  });

  connection.onHover(async ({ textDocument, position }) => {
    const at = await locate(textDocument.uri, position);
    if (!at) return null;
    switch (at.kind) {
      case 'items': {
        const target = itemsTargetAt(at.text, at.offset);
        const hover = target && itemsHover(at.project.types, target);
        return hover && target ? { ...hover, range: at.range(target) } : null;
      }
      case 'beans': {
        const target = beansTargetAt(at.text, at.offset);
        const hover = target && beansHover(at.project.beans, target);
        return hover && target ? { ...hover, range: at.range(target) } : null;
      }
      case 'spring': {
        const target = springTargetAt(at.text, at.offset, at.project.java);
        const hover = target && springHover(at.project, target, at.file);
        return hover && target ? { ...hover, range: at.range(target) } : null;
      }
      case 'java':
        return javaQueryHover(javaHere(at)) ?? javaHover(at.project, at.file, at.text, position) ?? null;
      case 'impex': {
        const doc = impexDocument(at.uri, at.text);
        const target = impexTargetAt(doc, at.project.types, at.offset);
        const hover = target && impexHover(at.project, target);
        return hover && target ? { ...hover, range: at.range(target.span) } : null;
      }
      case 'flexibleSearch':
      case 'polyglot': {
        const doc = fxsDocument(at.uri, at.text);
        const target = fxsTargetAt(doc, at.project.types, at.offset);
        const hover = target && fxsHover(at.project, target);
        return hover && target ? { ...hover, range: at.range(target.span) } : null;
      }
      case 'backoffice':
        return backofficeHover(at.project, backofficeDocument(at.uri, at.text, at.file), at.text, at.offset);
      case 'process':
        return processHover(processHere(at));
      case 'localextensions':
      case 'extensioninfo': {
        const target = extensionTargetAt(at.text, at.offset, at.kind);
        const hover = target && extensionHover(at.project.model, target, at.file);
        return hover && target ? { ...hover, range: at.range(target) } : null;
      }
    }
  });

  connection.onCompletion(async ({ textDocument, position }) => {
    const at = await locate(textDocument.uri, position);
    if (!at) return null;
    if (at.kind === 'localextensions' || at.kind === 'extensioninfo') {
      const target = extensionTargetAt(at.text, at.offset, at.kind);
      return target ? extensionCompletions(at.project.model, target, at.text) : null;
    }
    if (at.kind === 'spring') {
      const target = springTargetAt(at.text, at.offset, at.project.java);
      return target ? springCompletions(at.project.spring, target, at.text, at.file) : null;
    }
    if (at.kind === 'backoffice') return backofficeCompletions(at.project, backofficeDocument(at.uri, at.text, at.file), at.text, at.offset);
    if (at.kind === 'process') return processCompletions(processHere(at));
    if (at.kind === 'impex') {
      const doc = impexDocument(at.uri, at.text);
      const completion = impexCompletionAt(doc, at.project.types, at.offset);
      return completion ? impexCompletions(at.project, doc, completion) : null;
    }
    if (at.kind === 'flexibleSearch' || at.kind === 'polyglot') {
      const doc = fxsDocument(at.uri, at.text);
      const completion = fxsCompletionAt(doc, at.project.types, at.offset);
      return completion ? fxsCompletions(at.project, doc, completion) : null;
    }
    // In a Java string that holds a query, or is starting to.
    if (at.kind === 'java') return javaQueryCompletions(javaHere(at, true), { start: position, end: position }) ?? null;
    return null;
  });

  connection.onDocumentFormatting(async ({ textDocument }) => scriptFormatting(textDocument.uri));

  connection.onDocumentRangeFormatting(async ({ textDocument, range }) => scriptFormatting(textDocument.uri, range));

  /** ImpEx formats the blocks in the range; a query file is formatted whole. */
  async function scriptFormatting(uri: string, range?: { start: Position; end: Position }) {
    const at = await locate(uri, { line: 0, character: 0 });
    if (at?.kind === 'flexibleSearch' || at?.kind === 'polyglot') return fxsFormatting(fxsDocument(uri, at.text));
    if (at?.kind !== 'impex') return null;
    const doc = impexDocument(uri, at.text);
    const span = range && { start: doc.lines.offsetAt(range.start), end: doc.lines.offsetAt(range.end) };
    return formatImpex(doc, span, impexFormat).map((edit) => ({ range: at.range(edit.span), newText: edit.newText }));
  }

  connection.onRequest(IMPEX_ROW_QUERY_METHOD, async ({ textDocument, position }: TextDocumentPositionParams): Promise<ImpexRowQuery | null> => {
    const at = await locate(textDocument.uri, position);
    if (at?.kind !== 'impex') return null;
    return rowToFlexibleSearch(impexDocument(at.uri, at.text), at.project.types, at.offset, at.project.propertyMap()) ?? null;
  });

  connection.onRequest(COMPILED_BEAN_CLASS_METHOD, async ({ textDocument, position }: TextDocumentPositionParams): Promise<string | null> => {
    const at = await locate(textDocument.uri, position);
    let bean: SpringBean | undefined;
    if (at?.kind === 'spring') {
      const target = springTargetAt(at.text, at.offset, at.project.java);
      if (target?.kind === 'reference') bean = at.project.spring.resolve(at.project.spring.contextFor(at.file), target.name)?.bean;
    } else if (at?.kind === 'java') bean = javaBeanAt(at.project, at.file, at.text, position);
    else if (at?.kind === 'process') bean = processBeanAt(processHere(at));
    // A @Bean method's bean opens its configuration class.
    return bean?.compiled ? (bean.declaringClass ?? bean.className ?? null) : null;
  });

  // On a problem: the closest known names, or what's missing; and for a check, turning it off or
  // giving it another severity (the client writes the setting).
  connection.onCodeAction(async ({ textDocument, context }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    const at = context.diagnostics.length ? await locate(textDocument.uri, { line: 0, character: 0 }) : undefined;
    const text = document.getText();
    return context.diagnostics.flatMap((diagnostic) => {
      if (diagnostic.source !== 'SAP Commerce') return [];
      const fixes = quickFixes(at?.project, textDocument.uri, text, diagnostic);
      const check = (diagnostic.data as Partial<CheckData> | undefined)?.check;
      if (!check) return fixes;
      return [
        ...fixes,
        { title: `Turn off this check (${check})`, kind: CodeActionKind.QuickFix, diagnostics: [diagnostic], command: { title: 'Turn off', command: 'hybris.checks.set', arguments: [check, 'off'] } },
        { title: "Change this check's severity…", kind: CodeActionKind.QuickFix, diagnostics: [diagnostic], command: { title: 'Change severity', command: 'hybris.checks.configure', arguments: [check] } },
      ];
    });
  });

  /** What a rename at a document works on: an ImpEx file or a business process. */
  async function renameSubject(uri: string): Promise<{ subject: RenameSubject; document: TextDocument } | undefined> {
    const document = documents.get(uri);
    if (!document) return undefined;
    if (scriptKind(document) === 'impex') return { subject: { kind: 'impex', doc: impexDocument(uri, document.getText()) }, document };
    const at = await locate(uri, { line: 0, character: 0 });
    return at?.kind === 'process' ? { subject: { kind: 'process', definition: processHere(at).definition, text: at.text }, document } : undefined;
  }

  connection.onPrepareRename(async ({ textDocument, position }) => {
    const found = await renameSubject(textDocument.uri);
    return found ? prepareRename(found.subject, found.document.offsetAt(position)) : null;
  });

  connection.onRenameRequest(async ({ textDocument, position, newName }) => {
    const found = await renameSubject(textDocument.uri);
    const edits = found && rename(found.subject, found.document.offsetAt(position), newName);
    return edits ? { changes: { [textDocument.uri]: edits } } : null;
  });

  connection.onDocumentSymbol(({ textDocument }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    const name = URI.parse(textDocument.uri).path;
    const text = document.getText();
    if (scriptKind(document) === 'impex') return impexOutline(impexDocument(textDocument.uri, text));
    if (name.endsWith('-items.xml')) return itemsOutline(text);
    if (name.endsWith('-beans.xml')) return beansOutline(text);
    if (name.endsWith('-backoffice-config.xml')) return backofficeOutline(text);
    if (name.endsWith('/localextensions.xml') || name.endsWith('/extensioninfo.xml')) return extensionConfigOutline(text);
    if (isProcessDefinition(text)) return processOutline(text);
    if (isSpringXml(text)) return springOutline(text);
    return null;
  });

  connection.onFoldingRanges(({ textDocument }) => {
    const document = documents.get(textDocument.uri);
    return document && scriptKind(document) === 'impex' ? impexFolding(impexDocument(textDocument.uri, document.getText())) : null;
  });

  connection.onDocumentHighlight(async ({ textDocument, position }) => {
    const document = documents.get(textDocument.uri);
    if (!document) return null;
    if (scriptKind(document) === 'impex') return impexHighlights(impexDocument(textDocument.uri, document.getText()), document.offsetAt(position));
    const at = await locate(textDocument.uri, position);
    if (at?.kind === 'process') return processHighlights(processHere(at).definition, at.text, at.offset);
    if (at?.kind === 'spring') {
      const target = springTargetAt(at.text, at.offset, at.project.java);
      if (target?.kind === 'reference' || target?.kind === 'definition') return springHighlights(at.text, at.file, target.name);
    }
    return null;
  });

  connection.onDocumentLinks(async ({ textDocument }) => {
    const document = documents.get(textDocument.uri);
    const file = document && fileOf(textDocument.uri);
    const project = file ? workspace?.projectFor(file) : undefined;
    if (!document || !file || !project) return null;
    const name = path.basename(file);
    if (name === 'project.properties' || name === 'local.properties') return propertiesLinks(project.springResources, project.model.extensions, document.getText());
    if (!project.isSpringFile(file)) return null;
    const extension = project.model.extensions.find((e) => isInside(e.dir, file));
    return springLinks(project.springResources, extension, file, document.getText());
  });

  connection.onCodeLens(async ({ textDocument }) => {
    const at = await locate(textDocument.uri, { line: 0, character: 0 });
    if (!at) return null;
    if (at.kind === 'items') return itemsCodeLenses(at.project, at.file);
    if (at.kind === 'beans') return beansCodeLenses(at.project, at.file);
    if (at.kind === 'java') return javaCodeLenses(at.project, at.file, at.text);
    return null;
  });

  connection.onWorkspaceSymbol(async ({ query }) => {
    await ready;
    return workspace?.projects.flatMap((p) => [...typeSymbols(p.types, query), ...beanSymbols(p.beans, p.spring, query)]) ?? [];
  });

  connection.onRequest(TYPES_METHOD, async (): Promise<TypeListEntry[]> => {
    await ready;
    return workspace?.projects.flatMap((p) => [...typeList(p.types), ...beanList(p.beans)]) ?? [];
  });

  connection.onRequest(JAVA_HOVER_LINKS_METHOD, async ({ textDocument, position }: TextDocumentPositionParams) => {
    const at = await locate(textDocument.uri, position);
    return at?.kind === 'java' ? javaHoverLinks(at.project, at.file, at.text, position) : [];
  });

  connection.onRequest(TESTS_METHOD, async (): Promise<TestListEntry[]> => {
    await ready;
    return (
      workspace?.projects.map((p) => ({
        hybrisDir: p.layout.hybrisDir,
        ...(p.layout.platformDir ? { platformDir: p.layout.platformDir } : {}),
        junitDir: path.join(p.layout.hybrisDir, 'log', 'junit'),
        tests: discoverTests(p.model),
      })) ?? []
    );
  });

  connection.onRequest(EXTENSIONS_METHOD, async (): Promise<ExtensionListEntry[]> => {
    await ready;
    return workspace?.projects.flatMap(extensionList) ?? [];
  });

  connection.onRequest(SERVER_INFO_METHOD, async (): Promise<ServerInfo> => {
    await ready;
    return createServerInfo(options, version, workspace?.projects.map((p) => p.model) ?? []);
  });

  // --- Keeping up with changes ---------------------------------------------------------

  // The client sends the hybris.checks and hybris.impex.format settings when they change: publish
  // the problems again (the formatter reads its options when asked).
  connection.onDidChangeConfiguration(async ({ settings }) => {
    checks.update(settings);
    scheduleProjectChecks(0);
    impexFormat = impexFormatOptions((settings as { hybris?: { impex?: { format?: unknown } } } | undefined)?.hybris?.impex?.format);
    await ready;
    publishDiagnostics();
    validateOpenScripts();
  });

  const pendingUpdates = new Map<string, ReturnType<typeof setTimeout>>();

  documents.onDidChangeContent(({ document }) => {
    scheduleUpdate(document.uri, 300);
    // Backoffice config problems are published with the other configuration problems.
    if (document.uri.endsWith('-backoffice-config.xml')) schedulePublish(300);
    if (isValidated(document)) scheduleScriptValidation(document.uri, 300);
  });
  documents.onDidClose(({ document }) => {
    scheduleUpdate(document.uri, 0);
    backofficeDocuments.delete(document.uri);
    processDocuments.delete(document.uri);
    if (isValidated(document)) {
      clearTimeout(pendingValidations.get(document.uri));
      pendingValidations.delete(document.uri);
      impexDocuments.delete(document.uri);
      fxsDocuments.delete(document.uri);
      javaQueries.forget(document.uri);
      // Checked project-wide: its problems as saved on disk; else none once closed.
      const file = fileOf(document.uri);
      const project = file && projectChecked.has(document.uri) ? workspace?.projectFor(file) : undefined;
      void connection.sendDiagnostics({ uri: document.uri, diagnostics: (project && file && checkFile(project, file)) || [] });
    }
  });

  connection.onDidChangeWatchedFiles(async ({ changes }) => {
    await ready;
    const reload = new Set<ProjectState>();
    const springChanged = new Set<ProjectState>();
    let itemsChanged = false;
    for (const change of changes) {
      const file = fileOf(change.uri);
      const project = file ? workspace?.projectFor(file) : undefined;
      if (!file || !project) continue;
      const addedOrRemoved = change.type !== FileChangeType.Changed;
      if (file.endsWith('.java')) {
        // A component scan may find a new class, lose one, or see a bean renamed.
        const kind: JavaChange = change.type === FileChangeType.Created ? 'created' : change.type === FileChangeType.Deleted ? 'deleted' : 'changed';
        if (project.javaFileChanged(file, kind)) springChanged.add(project);
      } else if (isExtensionConfigFile(file) || (addedOrRemoved && /-(items|beans)\.xml$/.test(file))) reload.add(project);
      else if (file.endsWith('.impex')) {
        if (addedOrRemoved) project.impex.forgetFileList();
      } else if (!documents.get(change.uri)) {
        project.updateFile(file);
        if (project.isItemsFile(file) || project.isBeansFile(file) || project.isSpringFile(file) || file.endsWith('-backoffice-config.xml')) itemsChanged = true;
      }
    }
    for (const project of reload) logProject(project, project.load());
    for (const project of reload) inBackground(readCompiledInBackground(project));
    for (const project of springChanged) if (!reload.has(project)) project.rebuildSpringIndex();
    if (reload.size > 0 || itemsChanged || springChanged.size > 0) publishDiagnostics();
    if (reload.size > 0) {
      void connection.sendNotification(PROJECTS_CHANGED_NOTIFICATION);
    }
    // Types or properties may have changed under the open ImpEx and query files.
    if (changes.some((c) => !c.uri.endsWith('.impex'))) validateOpenScripts();
    // Saved, added or removed ImpEx, query and process files, or what they depend on, project-wide.
    if (checksProjectWide()) scheduleProjectChecks(changes.some((c) => /-(items|beans)\.xml$|\.properties$/.test(c.uri)) ? 2000 : 500);
  });

  function scheduleUpdate(uri: string, delayMs: number): void {
    if (disposed) return;
    const file = URI.parse(uri).scheme === 'file' ? fileOf(uri) : undefined;
    const project = file ? workspace?.projectFor(file) : undefined;
    if (!file || !project) return;
    if (project.isScannedJavaFile(file)) {
      // An edited class in a scanned package: rebuild the Spring index if its bean changed.
      clearTimeout(pendingUpdates.get(file));
      pendingUpdates.set(
        file,
        setTimeout(() => {
          pendingUpdates.delete(file);
          if (project.javaFileChanged(file, 'edited')) {
            project.rebuildSpringIndex();
            validateOpenScripts();
            publishDiagnostics();
          }
        }, delayMs),
      );
      return;
    }
    if (!(project.isItemsFile(file) || project.isBeansFile(file) || project.isSpringFile(file))) return;
    clearTimeout(pendingUpdates.get(file));
    pendingUpdates.set(
      file,
      setTimeout(() => {
        pendingUpdates.delete(file);
        project.updateFile(file);
        // Open process files check their beans against the Spring index; Spring files are checked whole.
        if (project.isSpringFile(file)) {
          validateOpenScripts();
          publishDiagnostics();
        }
        if (project.isBeansFile(file)) publishDiagnostics();
        if (project.isItemsFile(file)) {
          publishDiagnostics();
          validateOpenScripts();
        }
      }, delayMs),
    );
  }

  // --- ImpEx and query documents -------------------------------------------------------

  /** Documents in our own languages, which work saved or not and outside the installation. */
  type ScriptKind = 'impex' | 'flexibleSearch' | 'polyglot';

  const impexDocuments = new Map<string, { text: string; doc: ImpexDocument }>();
  const fxsDocuments = new Map<string, { text: string; doc: FxsDocument }>();
  const pendingValidations = new Map<string, ReturnType<typeof setTimeout>>();

  function scriptKind(document: TextDocument): ScriptKind | undefined {
    const uri = document.uri.toLowerCase();
    if (document.languageId === 'impex' || uri.endsWith('.impex')) return 'impex';
    if (document.languageId === 'polyglotquery' || uri.endsWith('.pgq')) return 'polyglot';
    if (document.languageId === 'flexiblesearch' || uri.endsWith('.fxs') || uri.endsWith('.flexsearch')) return 'flexibleSearch';
    return undefined;
  }

  const backofficeDocuments = new Map<string, { text: string; file: BackofficeFile }>();

  function backofficeDocument(uri: string, text: string, file: string): BackofficeFile {
    const cached = backofficeDocuments.get(uri);
    if (cached?.text === text) return cached.file;
    const parsed = parseBackofficeConfig(text, file, '');
    backofficeDocuments.set(uri, { text, file: parsed });
    return parsed;
  }

  let pendingPublish: ReturnType<typeof setTimeout> | undefined;

  function schedulePublish(delayMs: number): void {
    if (disposed) return;
    clearTimeout(pendingPublish);
    pendingPublish = setTimeout(publishDiagnostics, delayMs);
  }

  /**
   * Documents whose problems we publish while they're open: ours, Java for the queries in it, and
   * business process files.
   */
  function isValidated(document: TextDocument): boolean {
    return Boolean(scriptKind(document)) || document.languageId === 'java' || document.uri.endsWith('.java') || isProcessDocument(document);
  }

  function isProcessDocument(document: TextDocument): boolean {
    return document.uri.endsWith('.xml') && isProcessDefinition(document.getText());
  }

  const processDocuments = new Map<string, { text: string; definition: ProcessDefinition }>();

  /** The parsed process file, reused while its text doesn't change. */
  function processHere(at: { project: ProjectState; uri: string; file: string; text: string; offset: number }): ProcessHere {
    const cached = processDocuments.get(at.uri);
    let definition = cached?.text === at.text ? cached.definition : undefined;
    if (!definition) {
      definition = parseProcessXml(at.text) ?? { nodes: [], references: [] };
      processDocuments.set(at.uri, { text: at.text, definition });
    }
    return { project: at.project, uri: at.uri, file: at.file, text: at.text, offset: at.offset, definition };
  }

  const javaQueries = new JavaQueryCache();

  function javaHere(at: { project: ProjectState; uri: string; text: string; offset: number }, partial = false): JavaQueryHere {
    return { project: at.project, uri: at.uri, text: at.text, offset: at.offset, queries: javaQueries.queries(at.uri, at.text, at.project.types, partial) };
  }

  function fxsDocument(uri: string, text: string): FxsDocument {
    const cached = fxsDocuments.get(uri);
    if (cached?.text === text) return cached.doc;
    const doc = parseFlexibleSearch(text);
    fxsDocuments.set(uri, { text, doc });
    return doc;
  }

  /** The parsed document, reused while its text doesn't change. */
  function impexDocument(uri: string, text: string): ImpexDocument {
    const cached = impexDocuments.get(uri);
    if (cached?.text === text) return cached.doc;
    const doc = parseImpex(text);
    impexDocuments.set(uri, { text, doc });
    return doc;
  }

  function scheduleScriptValidation(uri: string, delayMs: number): void {
    if (disposed) return;
    clearTimeout(pendingValidations.get(uri));
    pendingValidations.set(
      uri,
      setTimeout(() => {
        pendingValidations.delete(uri);
        inBackground(validateScript(uri));
      }, delayMs),
    );
  }

  async function validateScript(uri: string): Promise<void> {
    const at = await locate(uri, { line: 0, character: 0 });
    if (at?.kind === 'impex') void connection.sendDiagnostics({ uri, diagnostics: checks.apply('impex', impexDiagnostics(at.project, impexDocument(uri, at.text))) });
    else if (at?.kind === 'flexibleSearch' || at?.kind === 'polyglot') {
      void connection.sendDiagnostics({ uri, diagnostics: checks.apply('flexibleSearch', fxsDiagnostics(at.project, fxsDocument(uri, at.text), at.kind)) });
    } else if (at?.kind === 'java') {
      void connection.sendDiagnostics({ uri, diagnostics: checks.apply('flexibleSearch', javaQueryDiagnostics(at.project, javaQueries.queries(uri, at.text, at.project.types), at.text)) });
    } else if (at?.kind === 'process') {
      void connection.sendDiagnostics({ uri, diagnostics: checks.apply('businessProcess', processDiagnostics(processHere(at))) });
    }
  }

  function validateOpenScripts(): void {
    for (const document of documents.all()) if (isValidated(document)) scheduleScriptValidation(document.uri, 0);
  }

  // --- Helpers -------------------------------------------------------------------------

  function openText(file: string): string | undefined {
    return documents.get(toUri(file))?.getText();
  }

  /**
   * The file on disk a document stands for. Besides `file:` URIs this covers diff and PR views
   * (git:, review:, pr: and similar schemes), whose path is the file's path, or its path relative
   * to a workspace folder; and classes Red Hat Java opens from jars (jdt:), when the project has
   * their source.
   */
  function fileOf(uri: string): string | undefined {
    const parsed = URI.parse(uri);
    if (parsed.scheme === 'file') return normalizeDrive(parsed.fsPath);
    const inJar = jarFileOf(uri);
    if (inJar) return inJar;
    // A class Red Hat Java opens from a jar, when the project has its source: a Model class from
    // models.jar is its generated source, so items.xml is a lens away.
    const className = jdtClassName(uri);
    if (className) return workspace?.projects.map((p) => p.java.find(className)).find((f) => f !== undefined);
    const candidates = [parsed.fsPath, ...(options.workspaceFolders ?? []).map((folder) => path.join(folder, parsed.path))];
    return candidates.find((candidate) => workspace?.projectFor(candidate) && existsSync(candidate));
  }

  /**
   * The project, text and cursor offset for a request; undefined outside SAP Commerce files. An
   * ImpEx or query file outside the installation, or not saved yet, belongs to the only project if
   * there's one.
   */
  async function locate(uri: string, position: Position) {
    await ready;
    const document = documents.get(uri);
    if (!document) return undefined;
    const file = fileOf(uri);
    const script = scriptKind(document);
    const only = workspace?.projects.length === 1 ? workspace.projects[0] : undefined;
    const project = (file ? workspace?.projectFor(file) : undefined) ?? (script ? only : undefined);
    const text = document.getText();
    const kind: FileKind | undefined = script ?? (file && project ? kindOf(project, file, text) : undefined);
    if (!project || !kind || (!file && !script)) return undefined;
    return {
      uri,
      file: file ?? '',
      project,
      kind,
      text,
      offset: document.offsetAt(position),
      range: (span: { start: number; end: number }) => ({ start: document.positionAt(span.start), end: document.positionAt(span.end) }),
    };
  }

  function extensionList(project: ProjectState): ExtensionListEntry[] {
    return project.model.extensions.map((e) => {
      const candidates: [string, string][] = [
        ['extensioninfo.xml', e.file],
        ['project.properties', path.join(e.dir, 'project.properties')],
        [`${e.name}-items.xml`, itemsXmlPath(e.dir, e.name)],
        [`${e.name}-beans.xml`, beansXmlPath(e.dir, e.name)],
        [`${e.name}-spring.xml`, path.join(e.dir, 'resources', `${e.name}-spring.xml`)],
      ];
      return {
        hybrisDir: project.layout.hybrisDir,
        name: e.name,
        dir: e.dir,
        area: e.area,
        reason: e.reason,
        ...(e.requiredBy ? { requiredBy: e.requiredBy } : {}),
        requires: e.requires,
        ...(e.webModule?.webRoot ? { webRoot: e.webModule.webRoot } : {}),
        files: candidates.filter(([, file]) => existsSync(file)).map(([label, file]) => ({ label, file })),
      };
    });
  }

  function publishDiagnostics(): void {
    const current = new Set<string>();
    for (const project of workspace?.projects ?? []) {
      // Configuration problems and the items.xml checks, which can land in the same file; each kind
      // as its settings want it.
      const byFile = checks.applyByFile('configuration', diagnosticsByFile(project.model));
      const kinds = [
        checks.applyByFile('itemsXml', itemsDiagnosticsByFile(project)),
        checks.applyByFile('beansXml', beansDiagnosticsByFile(project)),
        checks.applyByFile('backoffice', backofficeDiagnosticsByFile(project, openText)),
        checks.applyByFile('springXml', springDiagnosticsByFile(project)),
      ];
      for (const kind of kinds) {
        for (const [file, diagnostics] of kind) byFile.set(file, [...(byFile.get(file) ?? []), ...diagnostics]);
      }
      for (const [file, diagnostics] of byFile) {
        const uri = toUri(file);
        current.add(uri);
        void connection.sendDiagnostics({ uri, diagnostics });
      }
    }
    for (const uri of publishedDiagnostics) if (!current.has(uri)) void connection.sendDiagnostics({ uri, diagnostics: [] });
    publishedDiagnostics.clear();
    for (const uri of current) publishedDiagnostics.add(uri);
  }

  /**
   * After loading: the jars the startup left out (no cache yet), then the Spring index again; then
   * what every jar holds, which the Spring checks wait for.
   */
  async function readCompiledInBackground(project: ProjectState): Promise<void> {
    const started = Date.now();
    const count = await project.readCompiledInBackground();
    if (count) {
      connection.console.info(`${project.layout.hybrisDir}: ${count} jars and class folders without sources read in ${Date.now() - started} ms; Spring index rebuilt`);
      validateOpenScripts();
    }
    const jarsStarted = Date.now();
    if (!(await project.readJarsInBackground())) return;
    connection.console.info(`${project.layout.hybrisDir}: the classes and XML files of the jars read in ${Date.now() - jarsStarted} ms (${project.jarContents?.classCount ?? 0} classes); Spring index rebuilt with the XML in jars`);
    // Open process files check their beans against the index, which now has the jars' beans too.
    validateOpenScripts();
    publishDiagnostics();
  }

  // --- Problems of the whole project (hybris.checks.scope) ------------------------------

  /** Files whose problems the project-wide checks published (closed files). */
  const projectChecked = new Set<string>();
  let projectCheckRun = 0;
  let pendingProjectChecks: ReturnType<typeof setTimeout> | undefined;

  function checksProjectWide(): boolean {
    return checks.value('hybris.checks.scope') === 'customExtensions';
  }

  function scheduleProjectChecks(delayMs: number): void {
    if (disposed) return;
    clearTimeout(pendingProjectChecks);
    pendingProjectChecks = setTimeout(() => inBackground(checkProject()), delayMs);
  }

  /** The problems of one ImpEx, query or process file, read from disk (or the editor). */
  function checkFile(project: ProjectState, file: string): Diagnostic[] | undefined {
    let text: string;
    try {
      text = openText(file) ?? readText(file);
    } catch {
      return undefined;
    }
    const lower = file.toLowerCase();
    if (lower.endsWith('.impex')) return checks.apply('impex', impexDiagnostics(project, parseImpex(text)));
    if (lower.endsWith('.pgq')) return checks.apply('flexibleSearch', fxsDiagnostics(project, parseFlexibleSearch(text), 'polyglot'));
    if (lower.endsWith('.fxs') || lower.endsWith('.flexsearch')) return checks.apply('flexibleSearch', fxsDiagnostics(project, parseFlexibleSearch(text), 'flexibleSearch'));
    const definition = lower.endsWith('.xml') && isProcessDefinition(text) ? parseProcessXml(text) : undefined;
    return definition ? checks.apply('businessProcess', processDiagnostics({ project, uri: toUri(file), file, text, definition })) : undefined;
  }

  /**
   * Checks the ImpEx, query and process files of the project's own extensions in the background,
   * a slice at a time, and publishes their problems (open files are checked as they're edited).
   * With the scope back to open files, clears what it published.
   */
  async function checkProject(): Promise<void> {
    const run = ++projectCheckRun;
    const seen = new Set<string>();
    if (checksProjectWide()) {
      let slice = performance.now();
      for (const project of workspace?.projects ?? []) {
        for (const file of projectCheckFiles(project)) {
          if (run !== projectCheckRun) return;
          const uri = toUri(file);
          seen.add(uri);
          if (documents.get(uri)) continue;
          void connection.sendDiagnostics({ uri, diagnostics: checkFile(project, file) ?? [] });
          projectChecked.add(uri);
          if (performance.now() - slice >= 40) {
            await new Promise((resolve) => setImmediate(resolve));
            slice = performance.now();
          }
        }
      }
    }
    for (const uri of projectChecked) {
      if (seen.has(uri)) continue;
      projectChecked.delete(uri);
      if (!documents.get(uri)) void connection.sendDiagnostics({ uri, diagnostics: [] });
    }
  }

  function logProject(project: ProjectState, stats: LoadStats): void {
    const s = summarizeProject(project.model);
    connection.console.info(
      `${s.hybrisDir}: ${s.extensionCount} extensions loaded (platform ${s.byArea.platform}, modules ${s.byArea.modules}, ` +
        `custom ${s.byArea.custom}, other ${s.byArea.other}) of ${s.availableCount} on disk in ${stats.discoveryMs} ms; ` +
        `${project.types.size} types in ${stats.typesMs} ms, ${project.beans.size} DTO beans in ${stats.beansMs} ms, ` +
        `${project.spring.files.size} Spring files in ${stats.springMs} ms (cache: ${stats.cacheHits} hits, ${stats.cacheMisses} misses)`,
    );
    for (const problem of project.model.problems) {
      const where = problem.file ? ` (${problem.file}${problem.range ? `:${problem.range.start.line + 1}` : ''})` : '';
      connection.console.log(`  ${problem.severity}: ${problem.message}${where}`);
    }
  }

  documents.listen(connection);
  connection.listen();

  return {
    async dispose() {
      disposed = true;
      clearTimeout(warmUp);
      clearTimeout(pendingPublish);
      clearTimeout(pendingProjectChecks);
      for (const pending of [pendingUpdates, pendingValidations]) {
        for (const timer of pending.values()) clearTimeout(timer);
        pending.clear();
      }
      // Background work can start more of itself (the warm-up starts the project checks).
      while (background.size) await Promise.allSettled([...background]);
    },
  };
}
