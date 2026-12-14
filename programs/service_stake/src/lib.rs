use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use anchor_spl::token::{self, Mint, Token, TokenAccount, MintTo, FreezeAccount, ThawAccount};

declare_id!("5VyTFCQei51Tbuxd6x5wYbC1writ7pxDzMgbd6K1nARJ");

#[program]
pub mod service_stake {
    use super::*;


    // Independent software identity and immutable version history. No market
    // state or payment is required to publish (only ordinary account rent).
    pub fn create_artifact_registry(ctx: Context<CreateArtifactRegistry>, namespace: [u8;32]) -> Result<()> {
        require!(namespace != [0;32], ArtifactFault::InvalidDigest);
        let r = &mut ctx.accounts.registry;
        r.authority = ctx.accounts.authority.key();
        r.namespace = namespace;
        r.count = 0;
        r.head = [0;32];
        Ok(())
    }

    pub fn publish_artifact(ctx: Context<PublishArtifact>, version: u64, parent: [u8;32],
        artifact: [u8;32], manifest: [u8;32]) -> Result<()> {
        let r = &mut ctx.accounts.registry;
        validate_artifact(r.count, r.head, version, parent, artifact, manifest)?;
        let release = &mut ctx.accounts.release;
        release.registry = r.key();
        release.version = version;
        release.parent = parent;
        release.artifact = artifact;
        release.manifest = manifest;
        release.slot = Clock::get()?.slot;
        r.count = version;
        r.head = artifact;
        Ok(())
    }


    // Coffer Compute Fabric: immutable task graph, explicit independent
    // reviewer, dependency-bound attestations. No escrow or automatic payout.
    pub fn create_fabric(ctx:Context<CreateFabric>, nonce:[u8;32], deadline:i64) -> Result<()> {
        let now=Clock::get()?.unix_timestamp;
        require!(nonce != [0;32] && deadline>now && now.checked_add(604800).map(|t|deadline<=t).unwrap_or(false),FabricFault::Terms);
        let f=&mut ctx.accounts.fabric;
        f.authority=ctx.accounts.authority.key(); f.nonce=nonce; f.deadline=deadline;
        f.count=0; f.accepted=0; f.state=0; f.plan=[0;32]; f.sealed_slot=0;
        Ok(())
    }
    pub fn append_fabric_task(ctx:Context<AppendFabricTask>, index:u16, deps:[u16;2], input:[u8;32], worker:Pubkey, reviewer:Pubkey) -> Result<()> {
        let f=&mut ctx.accounts.fabric;
        require!((f.state==0 || f.state==6) && Clock::get()?.unix_timestamp<f.deadline,FabricFault::Terms);
        require!(index==f.count && index<64 && input != [0;32] && worker != Pubkey::default() && reviewer != Pubkey::default() && worker != reviewer,FabricFault::Terms);
        validate_fabric_deps(index,deps)?;
        let release=&ctx.accounts.release;
        let t=&mut ctx.accounts.task;
        t.fabric=f.key(); t.index=index; t.deps=deps; t.release=release.key();
        t.artifact=release.artifact; t.input=input; t.worker=worker; t.reviewer=reviewer;
        t.state=0; t.bound=[0;32]; t.result=[0;32]; t.submitted_slot=0; t.reviewed_slot=0;
        f.plan=fabric_plan(&f.plan,index,deps,&t.artifact,&input,&worker,&reviewer);
        f.count+=1;
        Ok(())
    }
    pub fn seal_fabric(ctx:Context<ManageFabric>, count:u16, plan:[u8;32]) -> Result<()> {
        let f=&mut ctx.accounts.fabric;
        require!((f.state==0 || f.state==6) && Clock::get()?.unix_timestamp<f.deadline,FabricFault::Terms);
        require!(count>0 && count==f.count && plan==f.plan,FabricFault::Terms);
        f.state=if f.state==6 {7} else {1}; f.sealed_slot=Clock::get()?.slot;
        Ok(())
    }
    pub fn submit_fabric_task(ctx:Context<SubmitFabricTask>, result:[u8;32], bound:[u8;32]) -> Result<()> {
        let f=&ctx.accounts.fabric;
        fabric_active(f,1)?;
        let t=&mut ctx.accounts.task;
        require!(t.state==0 && result != [0;32],FabricFault::Terms);
        let mut outputs=[[0u8;32];2];
        let dep_count=t.deps.iter().filter(|&&d|d!=u16::MAX).count();
        require!(ctx.remaining_accounts.len()==dep_count,FabricFault::Dependency);
        for (i,info) in ctx.remaining_accounts.iter().enumerate() {
            let index=t.deps[i];
            let (expected,_)=Pubkey::find_program_address(&[b"fabric-task",f.key().as_ref(),&index.to_le_bytes()],ctx.program_id);
            require_keys_eq!(expected,info.key(),FabricFault::Dependency);
            require_keys_eq!(*info.owner,*ctx.program_id,FabricFault::Dependency);
            let bytes=info.try_borrow_data()?;
            let parent=FabricTask::try_deserialize(&mut &bytes[..])?;
            require!(parent.fabric==f.key() && parent.index==index && parent.state==2 && parent.result != [0;32],FabricFault::Dependency);
            outputs[i]=parent.result;
        }
        let expected=fabric_input(t.index,&t.input,&outputs);
        require!(bound==expected,FabricFault::Dependency);
        t.bound=bound; t.result=result; t.state=1; t.submitted_slot=Clock::get()?.slot;
        Ok(())
    }
    pub fn review_fabric_task(ctx:Context<ReviewFabricTask>, result:[u8;32], accept:bool) -> Result<()> {
        let f=&mut ctx.accounts.fabric;
        fabric_active(f,1)?;
        let t=&mut ctx.accounts.task;
        require!(t.state==1 && result==t.result,FabricFault::Terms);
        t.reviewed_slot=Clock::get()?.slot;
        if accept {
            t.state=2;
            f.accepted=f.accepted.checked_add(1).ok_or(FabricFault::Terms)?;
            require!(f.accepted<=f.count,FabricFault::Terms);
            if f.accepted==f.count {f.state=2;}
        } else {
            // Preserve the rejected result; fail the whole run atomically.
            t.state=3; f.state=4;
        }
        Ok(())
    }
    pub fn cancel_fabric(ctx:Context<ManageFabric>) -> Result<()> {
        let f=&mut ctx.accounts.fabric;
        require!(matches!(f.state,0|1|6|7),FabricFault::Terms);
        f.state=3;
        Ok(())
    }
    pub fn expire_fabric(ctx:Context<ExpireFabric>) -> Result<()> {
        let f=&mut ctx.accounts.fabric;
        require!(matches!(f.state,0|1|6|7) && Clock::get()?.unix_timestamp>=f.deadline,FabricFault::Terms);
        f.state=5;
        Ok(())
    }


    // Quorum fabrics have their own draft/active states (6/7). Legacy
    // single-reviewer submit/review instructions cannot accept these tasks.
    pub fn create_quorum_fabric(ctx:Context<CreateQuorumFabric>, nonce:[u8;32], deadline:i64, mission:[u8;32], workers:[Pubkey;3]) -> Result<()> {
        let now=Clock::get()?.unix_timestamp;
        require!(nonce != [0;32] && mission != [0;32] && deadline>now && now.checked_add(604800).map(|t|deadline<=t).unwrap_or(false),GridFault::Policy);
        require!(workers[0]!=Pubkey::default() && workers[0].to_bytes()<workers[1].to_bytes() && workers[1].to_bytes()<workers[2].to_bytes(),GridFault::Policy);
        let f=&mut ctx.accounts.fabric;
        f.authority=ctx.accounts.authority.key(); f.nonce=nonce; f.deadline=deadline;
        f.count=0; f.accepted=0; f.state=6; f.plan=[0;32]; f.sealed_slot=0;
        let p=&mut ctx.accounts.policy;
        p.fabric=f.key(); p.mission=mission; p.workers=workers;
        Ok(())
    }

    pub fn record_grid_vote(ctx:Context<RecordGridVote>, worker:Pubkey, lease:[u8;24], value:i32) -> Result<()> {
        let f=&mut ctx.accounts.fabric;
        fabric_active(f,7)?;
        let t=&mut ctx.accounts.task;
        require!(t.state==0 && t.index<f.count,GridFault::Vote);
        let policy=&ctx.accounts.policy;
        let member=policy.workers.iter().position(|w|*w==worker).ok_or(GridFault::Policy)?;
        let mut outputs=[[0u8;32];2];
        let dep_count=t.deps.iter().filter(|&&d|d!=u16::MAX).count();
        require!(ctx.remaining_accounts.len()==dep_count,GridFault::Vote);
        for (i,info) in ctx.remaining_accounts.iter().enumerate() {
            let index=t.deps[i];
            let (expected,_)=Pubkey::find_program_address(&[b"fabric-task",f.key().as_ref(),&index.to_le_bytes()],ctx.program_id);
            require_keys_eq!(expected,info.key(),GridFault::Vote);
            require_keys_eq!(*info.owner,*ctx.program_id,GridFault::Vote);
            let bytes=info.try_borrow_data()?;
            let parent=FabricTask::try_deserialize(&mut &bytes[..])?;
            require!(parent.fabric==f.key() && parent.index==index && parent.state==2 && parent.result != [0;32],GridFault::Vote);
            outputs[i]=parent.result;
        }
        let bound=fabric_input(t.index,&t.input,&outputs);
        let result=grid_output(value);
        let scope=anchor_lang::solana_program::hash::hashv(&[b"coffer-grid-scope-v2",ctx.program_id.as_ref(),f.key().as_ref()]).to_bytes();
        let message=grid_message(&scope,&policy.mission,t.index,&worker,&lease,&t.artifact,&bound,&result,value);
        let sysvar=&ctx.accounts.instructions.to_account_info();
        use anchor_lang::solana_program::sysvar::instructions::{load_current_index_checked,load_instruction_at_checked};
        let current=load_current_index_checked(sysvar)? as usize;
        require!(current>0,GridFault::Signature);
        let self_ix=load_instruction_at_checked(current,sysvar)?;
        require_keys_eq!(self_ix.program_id,*ctx.program_id,GridFault::Signature);
        let previous=load_instruction_at_checked(current-1,sysvar)?;
        require_keys_eq!(previous.program_id,anchor_lang::solana_program::pubkey!("Ed25519SigVerify111111111111111111111111111"),GridFault::Signature);
        require!(previous.accounts.is_empty() && grid_ed25519_layout(&previous.data,&worker,&message),GridFault::Signature);
        let receipt=&mut ctx.accounts.receipt;
        if receipt.mask==0 {
            receipt.fabric=f.key(); receipt.index=t.index; receipt.mask=0; receipt.values=[0;3]; receipt.vote_hashes=[[0;32];3]; receipt.slot=0;
        }
        require!(receipt.fabric==f.key() && receipt.index==t.index,GridFault::Vote);
        let (mask,values,outcome)=grid_tally(receipt.mask,receipt.values,member,value)?;
        receipt.mask=mask; receipt.values=values;
        receipt.vote_hashes[member]=anchor_lang::solana_program::hash::hash(&previous.data).to_bytes();
        receipt.slot=Clock::get()?.slot;
        if let Some(winner)=outcome {
            t.bound=bound; t.result=grid_output(winner); t.state=2;
            t.submitted_slot=receipt.slot; t.reviewed_slot=receipt.slot;
            f.accepted=f.accepted.checked_add(1).ok_or(GridFault::Vote)?;
            require!(f.accepted<=f.count,GridFault::Vote);
            if f.accepted==f.count {f.state=2;}
        } else if mask==7 {
            t.state=3; t.reviewed_slot=receipt.slot; f.state=4;
        }
        Ok(())
    }


    // Finite-expiry, fully collateralized path pools. This is not a perpetual futures contract.
    pub fn create_path(ctx:Context<CreatePath>, market_id:[u8;32], spec_hash:[u8;32], mode:u8,
        start:i64, interval:i64, band_bps:u16, lower:u64, upper:u64, attestor:Pubkey)->Result<()> {
        let now=Clock::get()?.unix_timestamp;
        require!(start>now && interval>=120 && interval<=604800 && start.checked_add(2*interval+60).is_some()
            && spec_hash != [0;32] && attestor != Pubkey::default() && mode<4,Fault::Terms);
        // For oracle modes, the existing attestor field stores immutable feed ID bytes.
        if mode>=2 {require!(attestor.to_bytes()==SOL_USD_FEED,Fault::Terms);}
        require!((mode%2==0 && band_bps>0 && band_bps<=5000 && lower==0 && upper==0)
            || (mode%2==1 && band_bps==0 && lower>0 && upper>lower),Fault::Terms);
        let m=&mut ctx.accounts.path;
        m.creator=ctx.accounts.creator.key();m.market_id=market_id;m.spec_hash=spec_hash;
        m.attestor=attestor;m.mode=mode;m.start=start;m.interval=interval;m.band_bps=band_bps;
        m.lower=lower;m.upper=upper;
        Ok(())
    }
    pub fn stake_path(ctx:Context<StakePath>, outcome:u8, amount:u64)->Result<()> {
        let m=&mut ctx.accounts.path;
        require!(Clock::get()?.unix_timestamp<m.start && m.state==0 && amount>0
            && outcome < (if m.mode%2==0 {9} else {3}),Fault::Terms);
        let i=outcome as usize;
        m.total=m.total.checked_add(amount).ok_or(Fault::Overflow)?;
        m.pools[i]=m.pools[i].checked_add(amount).ok_or(Fault::Overflow)?;
        let p=&mut ctx.accounts.position;
        p.stakes[i]=p.stakes[i].checked_add(amount).ok_or(Fault::Overflow)?;
        deposit(&ctx.accounts.owner,&m.to_account_info(),&ctx.accounts.system_program,amount)
    }
    pub fn observe_path(ctx:Context<ObservePath>, index:u8, value:u64, evidence:[u8;32])->Result<()> {
        let m=&mut ctx.accounts.path;
        require!(m.mode<2 && m.state==0 && index<3 && index==m.count && value>0 && evidence != [0;32],Fault::Terms);
        let now=Clock::get()?.unix_timestamp;
        let scheduled=m.start+(index as i64)*m.interval;
        require!(now>=scheduled && now<scheduled+60,Fault::Terms);
        m.samples[index as usize]=value;m.evidence[index as usize]=evidence;m.observed_at[index as usize]=now;m.count+=1;
        Ok(())
    }
    // Price modes accept only fully verified Pyth Receiver accounts. No caller-supplied price.
    pub fn observe_pyth_path(ctx:Context<ObservePythPath>,index:u8)->Result<()> {
        let m=&mut ctx.accounts.path;
        require!(m.mode>=2 && m.mode<4 && m.state==0 && index<3 && index==m.count,Fault::Terms);
        let now=Clock::get()?.unix_timestamp;
        let scheduled=m.start+(index as i64)*m.interval;
        require!(now>=scheduled && now<scheduled+60,Fault::Terms);
        let info=&ctx.accounts.price_update;
        require_keys_eq!(*info.owner,PYTH_RECEIVER,Fault::Terms);
        let data=info.try_borrow_data()?;
        let (value,publish)=decode_pyth(&data,&m.attestor.to_bytes(),scheduled,now)?;
        m.samples[index as usize]=value;
        m.observed_at[index as usize]=publish;
        m.evidence[index as usize]=anchor_lang::solana_program::hash::hash(&data).to_bytes();
        m.count+=1;
        Ok(())
    }
    pub fn finalize_path(ctx:Context<FinalizePath>)->Result<()> {
        let m=&mut ctx.accounts.path;
        require!(m.state==0 && Clock::get()?.unix_timestamp>=m.start+2*m.interval+60,Fault::Terms);
        if m.count!=3 {m.state=2;return Ok(())}
        let winner=path_outcome(m.mode,m.samples,m.band_bps,m.lower,m.upper);
        m.winner=winner;
        m.state=if m.pools[winner as usize]==0 {2} else {1};
        Ok(())
    }
    pub fn claim_path(ctx:Context<ClaimPath>)->Result<()> {
        let m=&ctx.accounts.path;let p=&mut ctx.accounts.position;
        require!(m.state!=0 && !p.claimed,Fault::Terms);
        let due=if m.state==2 {p.stakes.iter().try_fold(0u64,|a,b|a.checked_add(*b)).ok_or(Fault::Overflow)?}
            else {ratio(m.total,p.stakes[m.winner as usize],m.pools[m.winner as usize])};
        require!(due>0,Fault::Empty);
        p.claimed=true;
        m.sub_lamports(due)?;ctx.accounts.owner.add_lamports(due)?;
        Ok(())
    }

    pub fn register(ctx: Context<Register>, digest: [u8;32], price: u64, cap: u64,
                    fund_until: i64, measure_until: i64, target: u64, creator_bps: u16) -> Result<()> {
        require!(price > 0 && cap > 0 && target > 0 && creator_bps <= 10_000
            && fund_until > Clock::get()?.unix_timestamp && measure_until > fund_until, Fault::Terms);
        let s = &mut ctx.accounts.service;
        s.creator = ctx.accounts.creator.key();
        s.digest = digest;
        s.price = price;
        s.cap = cap;
        s.fund_until = fund_until;
        s.measure_until = measure_until;
        s.target = target;
        s.creator_bps = creator_bps;
        Ok(())
    }

    pub fn underwrite(ctx: Context<Underwrite>, amount: u64) -> Result<()> {
        let s = &ctx.accounts.service;
        require!(Clock::get()?.unix_timestamp < s.fund_until && amount > 0
            && amount <= s.cap - s.raised, Fault::Terms);
        deposit(&ctx.accounts.owner,&s.to_account_info(),&ctx.accounts.system_program,amount)?;
        let seeds: &[&[u8]] = &[b"service",s.creator.as_ref(),s.digest.as_ref(), &[ctx.bumps.service]];
        let signer = &[seeds];
        let a = &ctx.accounts;
        if a.certificate.is_frozen() {
            token::thaw_account(CpiContext::new_with_signer(a.token_program.to_account_info(),
                ThawAccount { account:a.certificate.to_account_info(),mint:a.mint.to_account_info(),authority:s.to_account_info() },signer))?;
        }
        token::mint_to(CpiContext::new_with_signer(a.token_program.to_account_info(),
            MintTo { to:a.certificate.to_account_info(),mint:a.mint.to_account_info(),authority:s.to_account_info() },signer),amount)?;
        token::freeze_account(CpiContext::new_with_signer(a.token_program.to_account_info(),
            FreezeAccount { account:a.certificate.to_account_info(),mint:a.mint.to_account_info(),authority:s.to_account_info() },signer))?;
        ctx.accounts.position.units += amount;
        ctx.accounts.service.raised += amount;
        Ok(())
    }

    pub fn collect_capital(ctx: Context<Creator>) -> Result<()> {
        let s = &mut ctx.accounts.service;
        require!(s.raised == s.cap && !s.capital_paid, Fault::Terms);
        s.capital_paid = true;
        payout(s,&ctx.accounts.creator,s.cap)
    }

    pub fn redeem(ctx: Context<Redeem>) -> Result<()> {
        let s = &ctx.accounts.service;
        let p = &mut ctx.accounts.position;
        let earned = if s.raised == s.cap {
            ratio(s.fees - ratio(s.fees,s.creator_bps as u64,10_000),p.units,s.cap)
        } else {
            require!(Clock::get()?.unix_timestamp >= s.fund_until, Fault::Terms);
            p.units
        };
        require!(earned > p.paid,Fault::Empty);
        let due = earned - p.paid;
        p.paid = earned;
        payout(s,&ctx.accounts.owner,due)
    }

    pub fn collect_fees(ctx: Context<Creator>) -> Result<()> {
        let s = &mut ctx.accounts.service;
        let earned = ratio(s.fees,s.creator_bps as u64,10_000);
        require!(earned > s.creator_paid,Fault::Empty);
        let due = earned - s.creator_paid;
        s.creator_paid = earned;
        payout(s,&ctx.accounts.creator,due)
    }

    pub fn pay_call(ctx: Context<PayCall>, request: [u8;32]) -> Result<()> {
        let s = &mut ctx.accounts.service;
        require!(s.raised == s.cap,Fault::Terms);
        deposit(&ctx.accounts.payer,&s.to_account_info(),&ctx.accounts.system_program,s.price)?;
        record(s,&mut ctx.accounts.receipt,ctx.accounts.payer.key(),request)
    }

    pub fn open_budget(ctx: Context<OpenBudget>, limit:u64, expires:i64) -> Result<()> {
        require!(limit > 0 && expires > Clock::get()?.unix_timestamp,Fault::Terms);
        let b = &mut ctx.accounts.budget;
        b.owner = ctx.accounts.owner.key();
        b.agent = ctx.accounts.agent.key();
        b.service = ctx.accounts.service.key();
        b.remaining = limit;
        b.expires = expires;
        deposit(&ctx.accounts.owner,&b.to_account_info(),&ctx.accounts.system_program,limit)
    }

    pub fn agent_call(ctx: Context<AgentCall>, request:[u8;32]) -> Result<()> {
        let b = &mut ctx.accounts.budget;
        let s = &mut ctx.accounts.service;
        require!(s.raised == s.cap && Clock::get()?.unix_timestamp < b.expires && b.remaining >= s.price,Fault::Terms);
        b.remaining -= s.price;
        b.sub_lamports(s.price)?;
        s.add_lamports(s.price)?;
        record(s,&mut ctx.accounts.receipt,ctx.accounts.agent.key(),request)
    }

    pub fn revoke_budget(_ctx:Context<RevokeBudget>) -> Result<()> { Ok(()) }

    pub fn predict(ctx: Context<Predict>, yes: bool, stake: u64) -> Result<()> {
        let s = &mut ctx.accounts.service;
        require!(Clock::get()?.unix_timestamp < s.fund_until && stake > 0 && s.fees == 0,Fault::Terms);
        deposit(&ctx.accounts.owner,&s.to_account_info(),&ctx.accounts.system_program,stake)?;
        let i = yes as usize;
        s.pool[i] = s.pool[i].checked_add(stake).ok_or(Fault::Overflow)?;
        ctx.accounts.ticket.stake[i] += stake;
        Ok(())
    }

    pub fn settle(ctx: Context<Settle>) -> Result<()> {
        let s = &ctx.accounts.service;
        require!(Clock::get()?.unix_timestamp >= s.measure_until,Fault::Terms);
        let winner = (s.measured >= s.target) as usize;
        let t = &mut ctx.accounts.ticket;
        let total = s.pool[0].checked_add(s.pool[1]).ok_or(Fault::Overflow)?;
        let due = if s.raised < s.cap || s.pool.contains(&0) { t.stake[0] + t.stake[1] }
                  else { ratio(total,t.stake[winner],s.pool[winner]) };
        require!(!t.settled && due > 0,Fault::Empty);
        t.settled = true;
        payout(s,&ctx.accounts.owner,due)
    }
}

fn record(s:&mut Account<Service>, r:&mut Account<Receipt>, payer:Pubkey, request:[u8;32])->Result<()> {
        s.fees = s.fees.checked_add(s.price).ok_or(Fault::Overflow)?;
        if Clock::get()?.unix_timestamp < s.measure_until { s.measured += s.price; }
        
        r.service = s.key(); r.payer = payer; r.request = request;
        r.price = s.price; r.slot = Clock::get()?.slot;
    Ok(())
}
fn ratio(a:u64,b:u64,c:u64)->u64 { ((a as u128 * b as u128) / c as u128) as u64 }
fn deposit<'info>(payer:&Signer<'info>, dest:&AccountInfo<'info>, sys:&Program<'info,System>, amount:u64)->Result<()> {
    transfer(CpiContext::new(sys.to_account_info(), Transfer {from:payer.to_account_info(),to:dest.clone()}),amount)
}
fn payout<'info>(s:&Account<'info,Service>, receiver:&Signer<'info>, amount:u64)->Result<()> {
    s.sub_lamports(amount)?;
    receiver.add_lamports(amount)?;
    Ok(())
}

#[account]
#[derive(InitSpace)]
pub struct Service {
    pub creator:Pubkey, pub digest:[u8;32], pub price:u64, pub cap:u64, pub raised:u64,
    pub fund_until:i64, pub measure_until:i64, pub target:u64, pub creator_bps:u16,
    pub capital_paid:bool, pub fees:u64, pub measured:u64, pub creator_paid:u64, pub pool:[u64;2]
}
#[account]
#[derive(InitSpace)]
pub struct Position { pub units:u64, pub paid:u64 }
#[account]
#[derive(InitSpace)]
pub struct Ticket { pub stake:[u64;2], pub settled:bool }
#[account]
#[derive(InitSpace)]
pub struct Receipt { pub service:Pubkey, pub payer:Pubkey, pub request:[u8;32], pub price:u64, pub slot:u64 }

#[derive(Accounts)]
#[instruction(digest:[u8;32])]
pub struct Register<'info> {
    #[account(mut)] pub creator:Signer<'info>,
    #[account(init,payer=creator,space=8+Service::INIT_SPACE,seeds=[b"service",creator.key().as_ref(),digest.as_ref()],bump)]
    pub service:Account<'info,Service>,
    #[account(init,payer=creator,seeds=[b"mint",service.key().as_ref()],bump,mint::decimals=9,mint::authority=service,mint::freeze_authority=service)]
    pub mint:Account<'info,Mint>,
    pub system_program:Program<'info,System>, pub token_program:Program<'info,Token>
}

#[derive(Accounts)]
pub struct Underwrite<'info> {
    #[account(mut)] pub owner:Signer<'info>,
    #[account(mut,seeds=[b"service",service.creator.as_ref(),service.digest.as_ref()],bump)] pub service:Account<'info,Service>,
    #[account(mut,seeds=[b"mint",service.key().as_ref()],bump)] pub mint:Account<'info,Mint>,
    #[account(init_if_needed,payer=owner,seeds=[b"cert",service.key().as_ref(),owner.key().as_ref()],bump,token::mint=mint,token::authority=owner)]
    pub certificate:Account<'info,TokenAccount>,
    #[account(init_if_needed,payer=owner,space=8+Position::INIT_SPACE,seeds=[b"position",service.key().as_ref(),owner.key().as_ref()],bump)]
    pub position:Account<'info,Position>,
    pub system_program:Program<'info,System>, pub token_program:Program<'info,Token>
}
#[derive(Accounts)]
pub struct Creator<'info> {
    #[account(mut)] pub creator:Signer<'info>,
    #[account(mut,has_one=creator)] pub service:Account<'info,Service>
}
#[derive(Accounts)]
pub struct Redeem<'info> {
    #[account(mut)] pub owner:Signer<'info>,
    #[account(mut)] pub service:Account<'info,Service>,
    #[account(mut,seeds=[b"position",service.key().as_ref(),owner.key().as_ref()],bump)] pub position:Account<'info,Position>
}
#[derive(Accounts)]
#[instruction(request:[u8;32])]
pub struct PayCall<'info> {
    #[account(mut)] pub payer:Signer<'info>,
    #[account(mut)] pub service:Account<'info,Service>,
    #[account(init,payer=payer,space=8+Receipt::INIT_SPACE,seeds=[b"call",service.key().as_ref(),payer.key().as_ref(),request.as_ref()],bump)]
    pub receipt:Account<'info,Receipt>,
    pub system_program:Program<'info,System>
}
#[derive(Accounts)]
pub struct Predict<'info> {
    #[account(mut)] pub owner:Signer<'info>,
    #[account(mut)] pub service:Account<'info,Service>,
    #[account(init_if_needed,payer=owner,space=8+Ticket::INIT_SPACE,seeds=[b"ticket",service.key().as_ref(),owner.key().as_ref()],bump)]
    pub ticket:Account<'info,Ticket>,pub system_program:Program<'info,System>
}
#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(mut)] pub owner:Signer<'info>,
    #[account(mut)] pub service:Account<'info,Service>,
    #[account(mut,seeds=[b"ticket",service.key().as_ref(),owner.key().as_ref()],bump)] pub ticket:Account<'info,Ticket>
}
#[account]
#[derive(InitSpace)]
pub struct Budget {pub owner:Pubkey,pub agent:Pubkey,pub service:Pubkey,pub remaining:u64,pub expires:i64}
#[derive(Accounts)]
pub struct OpenBudget<'info> {
    #[account(mut)] pub owner:Signer<'info>,
    /// CHECK: delegate identity only. Spending requires its signature.
    pub agent:UncheckedAccount<'info>,
    pub service:Account<'info,Service>,
    #[account(init,payer=owner,space=8+Budget::INIT_SPACE,seeds=[b"budget",owner.key().as_ref(),agent.key().as_ref(),service.key().as_ref()],bump)]
    pub budget:Account<'info,Budget>,pub system_program:Program<'info,System>
}
#[derive(Accounts)]
#[instruction(request:[u8;32])]
pub struct AgentCall<'info> {
    #[account(mut)] pub agent:Signer<'info>,
    #[account(mut)] pub service:Account<'info,Service>,
    #[account(mut,has_one=agent,has_one=service)] pub budget:Account<'info,Budget>,
    #[account(init,payer=agent,space=8+Receipt::INIT_SPACE,seeds=[b"call",service.key().as_ref(),agent.key().as_ref(),request.as_ref()],bump)]
    pub receipt:Account<'info,Receipt>,pub system_program:Program<'info,System>
}
#[derive(Accounts)]
pub struct RevokeBudget<'info> {
    #[account(mut)] pub owner:Signer<'info>,
    #[account(mut,has_one=owner,close=owner)] pub budget:Account<'info,Budget>
}
#[error_code]
pub enum Fault { Terms, Empty, Overflow }


// Direction bins: down=0, flat=1, up=2. A move exactly at the band is directional.
fn path_leg(a:u64,b:u64,band:u16)->u8{
    let lhs=(b as u128)*10000;
    if lhs <= (a as u128)*(10000-band as u128) {0}
    else if lhs >= (a as u128)*(10000+band as u128) {2}
    else {1}
}
fn path_outcome(mode:u8,s:[u64;3],band:u16,lower:u64,upper:u64)->u8{
    if mode%2==0 {return 3*path_leg(s[0],s[1],band)+path_leg(s[1],s[2],band)}
    for v in s {if v<=lower{return 0} if v>=upper{return 1}}
    2 // neither barrier observed at scheduled samples
}
#[account]
#[derive(InitSpace)]
pub struct PathMarket {
    pub creator:Pubkey,pub market_id:[u8;32],pub spec_hash:[u8;32],pub attestor:Pubkey,
    pub mode:u8,pub start:i64,pub interval:i64,pub band_bps:u16,pub lower:u64,pub upper:u64,
    pub pools:[u64;9],pub total:u64,pub samples:[u64;3],pub evidence:[[u8;32];3],
    pub observed_at:[i64;3],pub count:u8,pub winner:u8,pub state:u8
}
#[account]
#[derive(InitSpace)]
pub struct PathPosition {pub stakes:[u64;9],pub claimed:bool}
#[derive(Accounts)]
#[instruction(market_id:[u8;32])]
pub struct CreatePath<'info>{
    #[account(mut)] pub creator:Signer<'info>,
    #[account(init,payer=creator,space=8+PathMarket::INIT_SPACE,seeds=[b"path",creator.key().as_ref(),market_id.as_ref()],bump)]
    pub path:Account<'info,PathMarket>,pub system_program:Program<'info,System>
}
#[derive(Accounts)]
pub struct StakePath<'info>{
    #[account(mut)] pub owner:Signer<'info>,
    #[account(mut)] pub path:Account<'info,PathMarket>,
    #[account(init_if_needed,payer=owner,space=8+PathPosition::INIT_SPACE,seeds=[b"path-position",path.key().as_ref(),owner.key().as_ref()],bump)]
    pub position:Account<'info,PathPosition>,pub system_program:Program<'info,System>
}
#[derive(Accounts)]
pub struct ObservePath<'info>{
    pub attestor:Signer<'info>,
    #[account(mut,has_one=attestor)] pub path:Account<'info,PathMarket>
}
#[derive(Accounts)]
pub struct FinalizePath<'info>{#[account(mut)] pub path:Account<'info,PathMarket>}
#[derive(Accounts)]
pub struct ClaimPath<'info>{
    #[account(mut)] pub owner:Signer<'info>,
    #[account(mut)] pub path:Account<'info,PathMarket>,
    #[account(mut,seeds=[b"path-position",path.key().as_ref(),owner.key().as_ref()],bump)] pub position:Account<'info,PathPosition>
}
#[cfg(test)]
mod path_tests{
 use super::*;
 #[test] fn distinct_paths_same_terminal(){
  assert_eq!(path_outcome(0,[10000,12000,11000],100,0,0),6);
  assert_eq!(path_outcome(0,[10000,9000,11000],100,0,0),2);
  assert_eq!(path_outcome(0,[10000,10000,10000],100,0,0),4);
 }
 #[test] fn first_sampled_barrier(){assert_eq!(path_outcome(1,[100,120,80],0,90,110),1);assert_eq!(path_outcome(1,[100,80,120],0,90,110),0);assert_eq!(path_outcome(1,[100,101,99],0,90,110),2);}
}


// Original Pyth Core Receiver (same program ID on devnet and mainnet).
const PYTH_RECEIVER:Pubkey=anchor_lang::solana_program::pubkey!("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ");
const SOL_USD_FEED:[u8;32]=[0xef,0x0d,0x8b,0x6f,0xda,0x2c,0xeb,0xa4,0x1d,0xa1,0x5d,0x40,0x95,0xd1,0xda,0x39,0x2a,0x0d,0x2f,0x8e,0xd0,0xc6,0xc7,0xbc,0x0f,0x4c,0xfa,0xc8,0xc2,0x80,0xb5,0x6d];
#[derive(Accounts)]
pub struct ObservePythPath<'info>{
    #[account(mut)] pub path:Account<'info,PathMarket>,
    /// CHECK: receiver ownership, account discriminator, full verification, feed ID and timestamp checked in instruction.
    pub price_update:UncheckedAccount<'info>
}
// Original PriceUpdateV2 Borsh wire format, Full verification variant only.
// The previous publish time must precede the checkpoint: first signed update at/after it.
fn decode_pyth(data:&[u8],feed:&[u8;32],scheduled:i64,now:i64)->Result<(u64,i64)>{
    let discriminator=anchor_lang::solana_program::hash::hash(b"account:PriceUpdateV2").to_bytes();
    require!(data.len()>=133 && data.len()<=134 && data[..8]==discriminator[..8] && data[40]==1 && data[41..73]==feed[..],Fault::Terms);
    let price=i64::from_le_bytes(data[73..81].try_into().unwrap());
    let conf=u64::from_le_bytes(data[81..89].try_into().unwrap());
    let exponent=i32::from_le_bytes(data[89..93].try_into().unwrap());
    let publish=i64::from_le_bytes(data[93..101].try_into().unwrap());
    let previous=i64::from_le_bytes(data[101..109].try_into().unwrap());
    require!(price>0 && exponent>=-12 && exponent<=0 && publish>=scheduled && publish<=now
        && previous<scheduled && previous>0 && now-publish<60
        && (conf as u128)*10000<=(price as u128)*100,Fault::Terms);
    // Canonical USD micro-units; no exponent-dependent discontinuity.
    let shift=exponent+6;
    let p=price as u128;
    let normalized=if shift>=0 {p.checked_mul(10u128.pow(shift as u32)).ok_or(Fault::Overflow)?}
        else {p/10u128.pow((-shift) as u32)};
    require!(normalized>0 && normalized<=u64::MAX as u128,Fault::Terms);
    Ok((normalized as u64,publish))
}
#[cfg(test)]
mod pyth_path_tests{
    use super::*;
    #[test] fn full_price_and_invalid_updates(){
        let mut d=vec![0u8;134];
        d[..8].copy_from_slice(&anchor_lang::solana_program::hash::hash(b"account:PriceUpdateV2").to_bytes()[..8]);
        d[40]=1;d[41..73].copy_from_slice(&SOL_USD_FEED);
        d[73..81].copy_from_slice(&10000000000i64.to_le_bytes());
        d[81..89].copy_from_slice(&1000000u64.to_le_bytes());
        d[89..93].copy_from_slice(&(-8i32).to_le_bytes());
        d[93..101].copy_from_slice(&1001i64.to_le_bytes());
        d[101..109].copy_from_slice(&999i64.to_le_bytes());
        assert_eq!(decode_pyth(&d,&SOL_USD_FEED,1000,1002).unwrap(),(100000000,1001));
        assert!(decode_pyth(&d,&[0;32],1000,1002).is_err());
        assert!(decode_pyth(&d,&SOL_USD_FEED,1000,1061).is_err());
        d[101..109].copy_from_slice(&1000i64.to_le_bytes());
        assert!(decode_pyth(&d,&SOL_USD_FEED,1000,1002).is_err());
        d[40]=0;assert!(decode_pyth(&d,&SOL_USD_FEED,1000,1002).is_err());
    }
}

#[account]
#[derive(InitSpace)]
pub struct ArtifactRegistry {
    pub authority: Pubkey,
    pub namespace: [u8;32],
    pub count: u64,
    pub head: [u8;32],
}

#[account]
#[derive(InitSpace)]
pub struct ArtifactRelease {
    pub registry: Pubkey,
    pub version: u64,
    pub parent: [u8;32],
    pub artifact: [u8;32],
    pub manifest: [u8;32],
    pub slot: u64,
}

#[derive(Accounts)]
#[instruction(namespace: [u8;32])]
pub struct CreateArtifactRegistry<'info> {
    #[account(mut)] pub authority: Signer<'info>,
    #[account(init, payer=authority, space=8+ArtifactRegistry::INIT_SPACE,
        seeds=[b"artifact-registry",authority.key().as_ref(),namespace.as_ref()],bump)]
    pub registry: Account<'info, ArtifactRegistry>,
    pub system_program: Program<'info,System>,
}

#[derive(Accounts)]
#[instruction(version: u64)]
pub struct PublishArtifact<'info> {
    #[account(mut)] pub authority: Signer<'info>,
    #[account(mut, has_one=authority,
        seeds=[b"artifact-registry",authority.key().as_ref(),registry.namespace.as_ref()],bump)]
    pub registry: Account<'info, ArtifactRegistry>,
    #[account(init, payer=authority, space=8+ArtifactRelease::INIT_SPACE,
        seeds=[b"artifact-release",registry.key().as_ref(),&version.to_le_bytes()],bump)]
    pub release: Account<'info, ArtifactRelease>,
    pub system_program: Program<'info,System>,
}

#[error_code]
pub enum ArtifactFault {
    #[msg("Release version is not the next version")] Version,
    #[msg("Parent is not the current registry head")] Parent,
    #[msg("Invalid or unchanged artifact or manifest digest")] InvalidDigest,
}

fn validate_artifact(count:u64, head:[u8;32], version:u64, parent:[u8;32],
    artifact:[u8;32], manifest:[u8;32]) -> Result<()> {
    require!(count.checked_add(1)==Some(version), ArtifactFault::Version);
    require!(parent==head, ArtifactFault::Parent);
    require!(artifact != [0;32] && artifact != head && manifest != [0;32], ArtifactFault::InvalidDigest);
    Ok(())
}

#[cfg(test)]
mod artifact_tests {
    use super::*;
    #[test]
    fn lineage_transition_guards() {
        assert!(validate_artifact(0,[0;32],1,[0;32],[1;32],[2;32]).is_ok());
        assert!(validate_artifact(1,[1;32],2,[1;32],[3;32],[2;32]).is_ok());
        assert!(validate_artifact(1,[1;32],3,[1;32],[3;32],[2;32]).is_err());
        assert!(validate_artifact(1,[1;32],2,[0;32],[3;32],[2;32]).is_err());
        assert!(validate_artifact(1,[1;32],2,[1;32],[1;32],[2;32]).is_err());
        assert!(validate_artifact(1,[1;32],2,[1;32],[0;32],[2;32]).is_err());
        assert!(validate_artifact(1,[1;32],2,[1;32],[3;32],[0;32]).is_err());
        assert!(validate_artifact(u64::MAX,[1;32],0,[1;32],[3;32],[2;32]).is_err());
    }
}

#[account]
#[derive(InitSpace)]
pub struct ComputeFabric {
    pub authority:Pubkey, pub nonce:[u8;32], pub deadline:i64,
    pub count:u16, pub accepted:u16, pub state:u8, pub plan:[u8;32], pub sealed_slot:u64
}
#[account]
#[derive(InitSpace)]
pub struct FabricTask {
    pub fabric:Pubkey, pub index:u16, pub deps:[u16;2], pub release:Pubkey,
    pub artifact:[u8;32], pub input:[u8;32], pub worker:Pubkey, pub reviewer:Pubkey,
    pub state:u8, pub bound:[u8;32], pub result:[u8;32],
    pub submitted_slot:u64, pub reviewed_slot:u64
}
#[derive(Accounts)]
#[instruction(nonce:[u8;32])]
pub struct CreateFabric<'info> {
    #[account(mut)] pub authority:Signer<'info>,
    #[account(init,payer=authority,space=8+ComputeFabric::INIT_SPACE,seeds=[b"compute-fabric",authority.key().as_ref(),nonce.as_ref()],bump)]
    pub fabric:Account<'info,ComputeFabric>,
    pub system_program:Program<'info,System>
}
#[derive(Accounts)]
#[instruction(index:u16)]
pub struct AppendFabricTask<'info> {
    #[account(mut)] pub authority:Signer<'info>,
    #[account(mut,has_one=authority,seeds=[b"compute-fabric",authority.key().as_ref(),fabric.nonce.as_ref()],bump)]
    pub fabric:Account<'info,ComputeFabric>,
    #[account(seeds=[b"artifact-release",release.registry.as_ref(),&release.version.to_le_bytes()],bump)]
    pub release:Account<'info,ArtifactRelease>,
    #[account(init,payer=authority,space=8+FabricTask::INIT_SPACE,seeds=[b"fabric-task",fabric.key().as_ref(),&index.to_le_bytes()],bump)]
    pub task:Account<'info,FabricTask>,
    pub system_program:Program<'info,System>
}
#[derive(Accounts)]
pub struct ManageFabric<'info> {
    pub authority:Signer<'info>,
    #[account(mut,has_one=authority)] pub fabric:Account<'info,ComputeFabric>
}
#[derive(Accounts)]
pub struct SubmitFabricTask<'info> {
    pub worker:Signer<'info>,
    pub fabric:Account<'info,ComputeFabric>,
    #[account(mut,has_one=fabric,has_one=worker,seeds=[b"fabric-task",fabric.key().as_ref(),&task.index.to_le_bytes()],bump)]
    pub task:Account<'info,FabricTask>
}
#[derive(Accounts)]
pub struct ReviewFabricTask<'info> {
    pub reviewer:Signer<'info>,
    #[account(mut)] pub fabric:Account<'info,ComputeFabric>,
    #[account(mut,has_one=fabric,has_one=reviewer,seeds=[b"fabric-task",fabric.key().as_ref(),&task.index.to_le_bytes()],bump)]
    pub task:Account<'info,FabricTask>
}
#[derive(Accounts)]
pub struct ExpireFabric<'info> { #[account(mut)] pub fabric:Account<'info,ComputeFabric> }
#[error_code]
pub enum FabricFault {
    #[msg("Invalid fabric state, terms or actor")] Terms,
    #[msg("Invalid dependency or bound input")] Dependency
}
fn fabric_active(f:&ComputeFabric,state:u8)->Result<()> {
    require!(f.state==state && Clock::get()?.unix_timestamp<f.deadline,FabricFault::Terms);
    Ok(())
}
fn validate_fabric_deps(index:u16,deps:[u16;2])->Result<()> {
    let [a,b]=deps;
    require!((a==u16::MAX && b==u16::MAX) || (a<index && (b==u16::MAX || (a<b && b<index))),FabricFault::Dependency);
    Ok(())
}
fn fabric_plan(previous:&[u8;32],index:u16,deps:[u16;2],artifact:&[u8;32],input:&[u8;32],worker:&Pubkey,reviewer:&Pubkey)->[u8;32] {
    anchor_lang::solana_program::hash::hashv(&[b"coffer-fabric-plan-v1",previous,&index.to_le_bytes(),&deps[0].to_le_bytes(),&deps[1].to_le_bytes(),artifact,input,worker.as_ref(),reviewer.as_ref()]).to_bytes()
}
fn fabric_input(index:u16,input:&[u8;32],parents:&[[u8;32];2])->[u8;32] {
    anchor_lang::solana_program::hash::hashv(&[b"coffer-fabric-input-v1",&index.to_le_bytes(),input,&parents[0],&parents[1]]).to_bytes()
}
#[cfg(test)]
mod fabric_tests {
    use super::*;
    #[test] fn dependency_graph_is_acyclic_and_canonical() {
        assert!(validate_fabric_deps(0,[u16::MAX;2]).is_ok());
        assert!(validate_fabric_deps(2,[0,1]).is_ok());
        assert!(validate_fabric_deps(2,[1,0]).is_err());
        assert!(validate_fabric_deps(2,[2,u16::MAX]).is_err());
        assert!(validate_fabric_deps(2,[u16::MAX,0]).is_err());
        assert!(validate_fabric_deps(2,[0,0]).is_err());
    }
    #[test] fn input_and_plan_bind_results_and_roles() {
        let input=[1;32];let p=[[2;32],[3;32]];
        assert_ne!(fabric_input(2,&input,&p),fabric_input(2,&input,&[[3;32],[2;32]]));
        let a=Pubkey::new_from_array([4;32]);let b=Pubkey::new_from_array([5;32]);
        assert_ne!(fabric_plan(&[0;32],2,[0,1],&[9;32],&input,&a,&b),fabric_plan(&[0;32],2,[0,1],&[9;32],&input,&b,&a));
    }
}

#[account]
#[derive(InitSpace)]
pub struct GridPolicy { pub fabric:Pubkey, pub mission:[u8;32], pub workers:[Pubkey;3] }
#[account]
#[derive(InitSpace)]
pub struct GridVoteReceipt { pub fabric:Pubkey, pub index:u16, pub mask:u8, pub values:[i32;3], pub vote_hashes:[[u8;32];3], pub slot:u64 }
#[derive(Accounts)]
#[instruction(nonce:[u8;32])]
pub struct CreateQuorumFabric<'info> {
    #[account(mut)] pub authority:Signer<'info>,
    #[account(init,payer=authority,space=8+ComputeFabric::INIT_SPACE,seeds=[b"compute-fabric",authority.key().as_ref(),nonce.as_ref()],bump)]
    pub fabric:Account<'info,ComputeFabric>,
    #[account(init,payer=authority,space=8+GridPolicy::INIT_SPACE,seeds=[b"grid-policy",fabric.key().as_ref()],bump)]
    pub policy:Account<'info,GridPolicy>,
    pub system_program:Program<'info,System>,
}
#[derive(Accounts)]
pub struct RecordGridVote<'info> {
    #[account(mut)] pub payer:Signer<'info>,
    #[account(mut)] pub fabric:Account<'info,ComputeFabric>,
    #[account(has_one=fabric,seeds=[b"grid-policy",fabric.key().as_ref()],bump)]
    pub policy:Account<'info,GridPolicy>,
    #[account(mut,has_one=fabric,seeds=[b"fabric-task",fabric.key().as_ref(),&task.index.to_le_bytes()],bump)]
    pub task:Account<'info,FabricTask>,
    #[account(init_if_needed,payer=payer,space=8+GridVoteReceipt::INIT_SPACE,seeds=[b"grid-vote",task.key().as_ref()],bump)]
    pub receipt:Account<'info,GridVoteReceipt>,
    /// CHECK: exact sysvar address checked; checked loaders parse its contents.
    #[account(address=anchor_lang::solana_program::sysvar::instructions::ID)]
    pub instructions:UncheckedAccount<'info>,
    pub system_program:Program<'info,System>,
}
#[error_code]
pub enum GridFault {
    #[msg("Invalid immutable grid policy")] Policy,
    #[msg("Invalid, duplicate or out-of-order vote")] Vote,
    #[msg("Missing or noncanonical Ed25519 verification instruction")] Signature,
}
fn grid_output(value:i32)->[u8;32] {
    anchor_lang::solana_program::hash::hashv(&[b"coffer-fabric-output-v1",&value.to_le_bytes()]).to_bytes()
}
fn grid_message(scope:&[u8;32],mission:&[u8;32],index:u16,worker:&Pubkey,lease:&[u8;24],artifact:&[u8;32],bound:&[u8;32],result:&[u8;32],value:i32)->Vec<u8> {
    let mut m=Vec::with_capacity(232);
    m.extend_from_slice(b"coffer-grid-v2");m.extend_from_slice(scope);m.extend_from_slice(mission);
    m.extend_from_slice(&index.to_le_bytes());m.extend_from_slice(worker.as_ref());m.extend_from_slice(lease);
    m.extend_from_slice(artifact);m.extend_from_slice(bound);m.extend_from_slice(result);m.extend_from_slice(&value.to_le_bytes());
    m
}
fn grid_ed25519_layout(data:&[u8],worker:&Pubkey,message:&[u8])->bool {
    if data.len()!=112+message.len() || data[0]!=1 || data[1]!=0 {return false}
    let expected=[48u16,u16::MAX,16,u16::MAX,112,message.len() as u16,u16::MAX];
    for (i,n) in expected.iter().enumerate() {
        if data[2+2*i..4+2*i]!=n.to_le_bytes() {return false}
    }
    &data[16..48]==worker.as_ref() && &data[112..]==message
}
fn grid_tally(mask:u8,mut values:[i32;3],member:usize,value:i32)->Result<(u8,[i32;3],Option<i32>)> {
    require!(member<3 && mask<=7 && (mask&(1u8<<member))==0,GridFault::Vote);
    let next=mask|(1u8<<member);values[member]=value;
    let matching=(0..3).filter(|&i|next&(1u8<<i)!=0 && values[i]==value).count();
    Ok((next,values,if matching>=2 {Some(value)} else {None}))
}
#[cfg(test)]
mod grid_quorum_tests {
    use super::*;
    #[test] fn majority_distinct_and_signed_zero() {
        let (m,v,w)=grid_tally(0,[0;3],0,0).unwrap();assert_eq!(w,None);
        assert!(grid_tally(m,v,0,0).is_err());
        let (m,v,w)=grid_tally(m,v,1,-1).unwrap();assert_eq!(w,None);
        assert_eq!(grid_tally(m,v,2,0).unwrap().2,Some(0));
        let (m,_,w)=grid_tally(m,v,2,2).unwrap();assert_eq!(m,7);assert_eq!(w,None);
    }
    #[test] fn canonical_precompile_layout() {
        let worker=Pubkey::new_from_array([9;32]);
        let message=grid_message(&[1;32],&[2;32],3,&worker,&[4;24],&[5;32],&[6;32],&grid_output(-42),-42);
        let mut data=vec![1,0];
        for n in [48u16,u16::MAX,16,u16::MAX,112,message.len() as u16,u16::MAX] {data.extend_from_slice(&n.to_le_bytes());}
        data.extend_from_slice(worker.as_ref());data.extend_from_slice(&[0;64]);data.extend_from_slice(&message);
        assert!(grid_ed25519_layout(&data,&worker,&message));
        data[4]=0;assert!(!grid_ed25519_layout(&data,&worker,&message));data[4]=255;
        assert!(!grid_ed25519_layout(&data,&Pubkey::new_from_array([8;32]),&message));
        assert!(!grid_ed25519_layout(&data[..16],&worker,&message));
    }
}
