#!/usr/bin/env python3
"""Local preview of site/dist under the GitHub Pages path.

    python3 site/serve.py        → http://127.0.0.1:4322/proofwright/
"""
import functools
import http.server
import pathlib
import tempfile

HERE = pathlib.Path(__file__).resolve().parent


def main() -> None:
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='pw-site-serve-'))
    (tmp / 'proofwright').symlink_to(HERE / 'dist', target_is_directory=True)
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(tmp))
    http.server.ThreadingHTTPServer(('127.0.0.1', 4322), handler).serve_forever()


if __name__ == '__main__':
    main()
