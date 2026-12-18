"""Run in a separate Jupyter kernel with an independently loaded, patched model.
No writes to serving weights. The caller owns model loading and the chat template.
"""
import ast
import json
import random
from pathlib import Path


def examples(seed, count):
    rng = random.Random(seed)
    for _ in range(count):
        a,b = rng.sample(['alert','incident','timeout','failure','offline','overload','outage','breach'],2)
        key = rng.choice(['message','text','event'])
        prompt = f'Write only Python. Define classify(state) returning a dict with priority urgent if state["{key}"] contains "{a}" or "{b}", otherwise normal.'
        answer = f'def classify(state):\n    urgent = "{a}" in state["{key}"] or "{b}" in state["{key}"]\n    return {{"priority": "urgent" if urgent else "normal"}}'
        yield dict(prompt=prompt,answer=answer)


def recall(seed, lines):
    rng=random.Random(seed)
    records=[f'item_{i} = {rng.getrandbits(48):012x}' for i in range(lines)]
    i=rng.randrange(lines)
    return dict(prompt='\n'.join(records)+f'\nReturn only the value of item_{i}.',answer=records[i].split()[-1])


def dataset():
    rows=list(examples(37,32))+[recall(i,64+(i%4)*32) for i in range(20)]
    rows=list({r['prompt']:r for r in rows}.values())
    held=[r for r in examples(201,12) if r['prompt'] not in {x['prompt'] for x in rows}]
    held=list({r['prompt']:r for r in held}.values())+[recall(101+i,96) for i in range(4)]
    return rows,held


def evaluate(generate, count_tokens):
    """generate must return only new text. Never exec generated text in the kernel."""
    results=[]
    for n in (32,128,512,1024):
        for seed in (700,701,702):
            r=recall(seed,n)
            results.append(dict(task='recall',tokens=count_tokens(r['prompt']),
                                passed=generate(r['prompt']).strip()==r['answer']))
    for r in dataset()[1]:
        if not r['answer'].startswith('def '):
            continue
        answer=generate(r['prompt']).strip()
        try:
            parsed=ast.parse(answer)
            exact=ast.dump(parsed)==ast.dump(ast.parse(r['answer']))
        except SyntaxError:
            exact=False
        results.append(dict(task='reference AST match',passed=exact))
    return results


def train(model, encode, output, reviewed=(), limit=4096):
    """encode(prompt, answer) -> (full token IDs, number of prefix tokens).
    Use the serving tokenizer with its actual assistant turn markers.
    """
    import torch
    from safetensors.torch import save_file
    from statistics import mean
    rows,held=dataset()
    rows.extend(reviewed)
    if {r['prompt'] for r in rows} & {r['prompt'] for r in held}:
        raise ValueError('Training and validation overlap')
    dest=Path(output)
    dest.mkdir(exist_ok=False,parents=True)
    model.requires_grad_(False)
    params={k:p for k,p in model.named_parameters() if 'language_model.layers.' in k
            and k.endswith('input_layernorm.weight') and p.is_floating_point()}
    if not params:
        raise ValueError('No Gemma text input layer norms found')
    original={k:p.detach().clone() for k,p in params.items()}
    for p in params.values():
        p.requires_grad_(True)
    device=model.get_input_embeddings().weight.device
    def loss(row):
        ids,n=encode(row['prompt'],row['answer'])
        if not 0<n<len(ids)<=limit:
            raise ValueError('Check template, context or answer length')
        x=torch.tensor([ids],device=device)
        labels=x.clone()
        labels[:,:n]=-100
        return model(input_ids=x,labels=labels,use_cache=False).loss
    @torch.no_grad()
    def validate():
        model.eval()
        return mean(loss(r).item() for r in held)
    before=validate()
    scores=dict.fromkeys(params,0.)
    for r in rows[:8]+rows[-4:]:
        model.zero_grad(set_to_none=True)
        loss(r).backward()
        for k,p in params.items():
            if p.grad is not None:
                scores[k]+=p.grad.detach().float().square().mean().item()
    selected=sorted((k for k in scores if scores[k]>0),key=scores.get,reverse=True)[:4]
    if not selected:
        raise RuntimeError('No gradient signal')
    for k,p in params.items():
        p.requires_grad_(k in selected)
    shadows={k:torch.nn.Parameter(params[k].detach().float().clone()) for k in selected}
    optimizer=torch.optim.AdamW(shadows.values(),lr=0.0002,weight_decay=0)
    random.Random(79).shuffle(rows)
    try:
        model.train()
        for row in rows:
            model.zero_grad(set_to_none=True)
            loss(row).backward()
            for k,w in shadows.items():
                w.grad=params[k].grad.detach().float()
            torch.nn.utils.clip_grad_norm_(list(shadows.values()),1.,error_if_nonfinite=True)
            optimizer.step()
            with torch.no_grad():
                for k,w in shadows.items():
                    params[k].copy_(w)
        after=validate()
        changed=sum((params[k]!=original[k]).sum().item() for k in selected)
        report=dict(before=before,after=after,selected=selected,changed=changed,examples=len(rows))
        (dest/'report.json').write_text(json.dumps(report,indent=2))
        if changed and after<before:
            save_file({k:params[k].detach().cpu().contiguous() for k in selected},str(dest/'candidate.safetensors'))
        return report
    finally:
        with torch.no_grad():
            for k,p in params.items():
                p.copy_(original[k])
        model.eval()


if __name__=='__main__':
    train_rows,validation=dataset()
    assert not {r['prompt'] for r in train_rows} & {r['prompt'] for r in validation}
    for row in train_rows+validation:
        if row['answer'].startswith('def '):
            ast.parse(row['answer'])
    print(len(train_rows),'training examples and',len(validation),'validation examples')
