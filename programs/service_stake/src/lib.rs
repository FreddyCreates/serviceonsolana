use anchor_lang::prelude::*;
use anchor_lang::system_program::{transfer, Transfer};
use anchor_spl::token::{self, Mint, Token, TokenAccount, MintTo, FreezeAccount, ThawAccount};

declare_id!("5VyTFCQei51Tbuxd6x5wYbC1writ7pxDzMgbd6K1nARJ");

#[program]
pub mod service_stake {
    use super::*;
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
