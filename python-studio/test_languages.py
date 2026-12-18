"""Run in the isolated Studio worker image as root, matching runner.py."""
import unittest
from runner import job, runtime


class LanguageTests(unittest.TestCase):
    def test_source_runtimes(self):
        examples = {
            'main.py': 'print(sum(range(7)))',
            'src/main.js': 'console.log([10,11].reduce((a,b)=>a+b))',
            'src/main.ts': 'import {total} from "./math.ts"; console.log(total([10,11]))',
            'main.rb': 'puts (1..6).sum',
            'main.php': '<?php echo array_sum(range(1,6));',
            'main.lua': 'print(3*7)',
            'main.pl': 'print 3*7;',
            'main.sh': 'echo $((3*7))',
            'main.bash': 'v=(10 11); echo $((v[0]+v[1]))',
            'Main.java': 'class Main {public static void main(String[] args){System.out.println(3*7);}}',
            'data.sql': 'create table t(n); insert into t values(10),(11); select sum(n) from t;',
        }
        for path,source in examples.items():
            with self.subTest(path=path):
                files={path:source}
                if path.endswith('.ts'):
                    files['src/math.ts']='export function total(xs:number[]){return xs.reduce((a,b)=>a+b)}'
                result=job(files,'script',{},path)
                self.assertTrue(result['ok'],result['log'][:500])
                self.assertEqual(result['log'].strip().splitlines()[-1], '[21]' if path.endswith('.sql') else '21')

    def test_failures(self):
        self.assertFalse(job({'bad.js':'throw Error("failed")'},'script',{},'bad.js')['ok'])
        self.assertFalse(job({'bad.sql':'SELECT * FROM missing;'},'script',{},'bad.sql')['ok'])
        with self.assertRaises(ValueError):
            runtime('unrecognized.exe')


if __name__=='__main__':
    unittest.main()
