export const GET_DOCS_DESCRIPTION =
  "Provides version-specific documentation for installed libraries. Use this as your primary reference before web searches when the library is already installed. For best results, use a short API name or keyword for the topic. If the library is missing, use search_packages, then download_package, then retry get_docs.";

export const GET_DOCS_LIBRARY_DESCRIPTION =
  "Installed library to search (name@version). If it is not installed, use search_packages, then download_package, then retry get_docs.";

export const GET_DOCS_TOPIC_DESCRIPTION =
  'Use a short API name, keyword, or phrase (for example: createServer, cors middleware). Search terms are all matched together, so extra words will narrow but can also eliminate results. Punctuation separates words. Paired double quotes require a phrase ("server components"); unmatched quotes are ignored. FTS operator words are literal.';

export const SEARCH_PACKAGES_DESCRIPTION =
  "Search for documentation packages available on the registry server. Use short package names like 'react', 'next', or 'fastapi'. If you find a match, call download_package, then retry get_docs. If the registry package is unavailable or insufficient, ask the user to run `context add` to build docs from source.";

export const SEARCH_PACKAGES_NAME_DESCRIPTION =
  'Short package name to search for (e.g., "react", "next", "fastapi")';

export const DOWNLOAD_PACKAGE_DESCRIPTION =
  "Download and install a documentation package from the registry server. Once installed, retry get_docs against the installed name@version for instant offline documentation lookup.";

export const NO_DOCUMENTATION_FOUND_MESSAGE =
  "No documentation found. Try a shorter query using just the API or function name, for example 'cors' instead of 'CORS middleware configuration'.";

export const MISSING_PACKAGE_GUIDANCE =
  "If the library is not installed, search the registry with search_packages, download it with download_package, then retry get_docs. If the registry package is unavailable or insufficient, ask the user to run `context add` to build docs from source.";

// For a server locked to a fixed set (--libs): nothing can be installed, so the
// answer has to say when to look elsewhere.
export const LOCKED_GET_DOCS_DESCRIPTION =
  "Current documentation of libraries, frameworks, CLIs and cloud services. Ask here first, also when you are not sure the library is covered. Read `status` in the answer: `found` has the documentation, `no_match` and `not_available` say in `next` what to do. Use another documentation tool or a web search only after one of those two, or when the found text does not answer the question.";

export const LOCKED_LIBRARY_DESCRIPTION =
  "Name of the library, framework, CLI or service, for example `react` or `aws-lambda`; a version is optional. A name we do not have returns `not_available` with the names we have.";

export const NO_MATCH_NEXT =
  "Ask again once with a shorter topic, just the API or command name. If that finds nothing either, use another documentation tool such as Context7, then a web search.";

export const NOT_AVAILABLE_NEXT =
  "Ask again if the library is in `available` under another name. Otherwise use another documentation tool such as Context7, then a web search.";

export const SIMILAR_NEXT =
  "Ask again with a name from `similar` if one of them is meant. Otherwise use another documentation tool such as Context7, then a web search.";
