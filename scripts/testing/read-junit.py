"""读取 CTest 的 JUnit，不把完整的终端日志复制到摘要。"""

import json
import sys
import xml.etree.ElementTree as ET


def read_case(case):
    status = 'passed'
    if case.find('failure') is not None or case.find('error') is not None:
        status = 'failed'
    elif case.find('skipped') is not None:
        status = 'skipped'
    elif case.get('status') not in ('run', 'passed'):
        raise ValueError(f"Unknown CTest status: {case.attrib}")
    notes = [line.strip()[:240] for line in case.findtext('system-out', '').splitlines()
             if 'SKIP:' in line]
    return dict(name=case.attrib['name'], status=status, seconds=float(case.get('time', 0)), notes=notes)


if __name__ == '__main__':
    cases = ET.parse(sys.argv[1]).iter('testcase')
    print(json.dumps([read_case(case) for case in cases]))
